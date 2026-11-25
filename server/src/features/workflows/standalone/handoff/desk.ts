import { randomBytes } from 'node:crypto';
import type { ChatMessage } from '../../../../../../contracts/workflow-chat.ts';
import type { TelegramUpdate } from '../../../../shared/telegram-api.ts';
import type { StaffSide } from '../channels/telegram/transport.ts';
import type { Sender } from '../channels/telegram/sender.ts';
import type { Texts } from '../channels/telegram/texts.ts';
import { cleanMessage, type Caller, type ChatReply, type Conversations, type HandoffDesk } from '../chat/conversations.ts';
import { logLine } from '../chat/log.ts';
import type { Usage } from '../chat/usage.ts';
import type { TelegramConfig } from '../config.ts';
import { RateWindow } from '../http/limits.ts';
import { issueCode, pairingOpen, tryCode } from './pairing.ts';
import { askLines, flat, pseudonym, staffText, visitorLine } from './relay.ts';
import type { Handoff, HandoffStore } from './store.ts';

type Message = NonNullable<TelegramUpdate['message']>;
type Callback = NonNullable<TelegramUpdate['callback_query']>;
const KEY_BYTES = 9;
const NAME_CHARS = 40;
const MINUTE_MS = 60_000;

export interface DeskDeps {
  store: HandoffStore;
  config: TelegramConfig;
  texts: Texts;
  usage: Usage;
  sender: Sender;
  conversations: Conversations;
  locale: (chatId: number) => string;
  deliver: (chatId: number, locale: string, reply: ChatReply, before: string | null) => Promise<void>;
}

// The staff desk: one paired group, where staff take, reply inside a taken conversation and end it, and nothing else.
export class Desk implements HandoffDesk, StaffSide {
  private readonly d: DeskDeps;

  private readonly relayRate: RateWindow;

  constructor(deps: DeskDeps) { this.d = deps; this.relayRate = new RateWindow(MINUTE_MS, deps.config.handoffRelayPerMinute); }

  private isStaff(userId: number): boolean { const ids = this.d.config.staffIds; return ids.length === 0 || ids.includes(userId); }

  // Saved only while the handoff is still open, so a send that raced a close never brings it back.
  private update(id: string, change: (h: Handoff) => Handoff): void { const now = this.d.store.get(id); if (now) this.d.store.save(change(now)); }

  private today(): string { return new Date().toISOString().slice(0, 10); }

  private visitorLine(chatId: number, key: Parameters<Texts['handoff']>[1]): string | null { return this.d.texts.handoff(this.d.locale(chatId), key); }

  async ask(conversationId: string, caller: Caller, turns: ChatMessage[], dueAt: number | null): Promise<boolean> {
    const { store, config: c, sender } = this.d;
    if (caller.channel !== 'telegram' || !caller.sid.startsWith('tg:')) return false;
    const chatId = Number(caller.sid.slice(3));
    const group = store.staff().group;
    const open = store.all();
    if (group === null || open.length >= c.handoffMaxOpen || store.asked(chatId, this.today()) >= c.handoffPerChatPerDay) return false;
    const name = pseudonym();
    const key = randomBytes(KEY_BYTES).toString('base64url');
    let ids: number[];
    try { ids = await sender.send(group, askLines(name, c.handoffShowName ? caller.name ?? null : null, turns, c.handoffContextTurns, c.handoffMessageChars), { buttons: [{ text: 'Take', callback_data: `take:${key}` }] }); } catch { return false; }
    const now = Date.now();
    store.save({ conversationId, chatId, key, pseudonym: name, locale: this.d.locale(chatId), state: 'asked', askedAt: now, deadline: dueAt ?? now + c.handoffTimeoutMs, takenBy: null, lastAt: now, header: ids[ids.length - 1]!, messageIds: ids });
    store.countAsked(chatId, this.today());
    this.d.usage.change((u) => { u.handoffs.asked += 1; });
    logLine('handoff.asked', { conversation: conversationId });
    return true;
  }

  async group(m: Message): Promise<boolean> {
    const { store, sender } = this.d;
    const group = store.staff().group;
    if (group !== null && m.chat.id === group) { await this.staffMessage(m, group); return true; }
    const pair = /^\/pair(?:@\w+)?\s+(\S+)/.exec(m.text ?? '');
    if (!pair || !pairingOpen(store)) return false;
    if (!tryCode(store, pair[1]!, m.chat.id)) { logLine('staff.refused', { why: 'code' }); return false; }
    logLine('staff.paired');
    await sender.send(m.chat.id, 'This group is now the staff desk. When a visitor asks for a person, tap Take, then reply to the bot\'s messages to answer.').catch(() => {});
    return true;
  }

  private async staffMessage(m: Message, group: number): Promise<void> {
    const replyTo = m.reply_to_message?.message_id;
    const h = replyTo ? this.d.store.all().find((x) => x.messageIds.includes(replyTo)) : undefined;
    if (!h) return;
    if (!m.from || !this.isStaff(m.from.id)) { logLine('staff.refused', { why: 'not-staff' }); return; }
    if (h.state !== 'taken') { logLine('staff.refused', { why: 'not-taken' }); await this.d.sender.send(group, 'Tap Take first.', { replyTo: m.message_id }).catch(() => {}); return; }
    if (typeof m.text !== 'string' || !m.text.trim()) return;
    const said = staffText('', m.text, this.d.config.handoffMessageChars);
    await this.d.sender.send(h.chatId, `${this.visitorLine(h.chatId, 'staffPrefix') ?? ''}${said}`);
    this.d.conversations.addTurn(h.conversationId, 'staff', said);
    this.update(h.conversationId, (now) => ({ ...now, lastAt: Date.now() }));
  }

  async callback(q: Callback): Promise<boolean> {
    const m = /^(take|end):([\w-]{1,32})$/.exec(q.data ?? '');
    if (!m) return false;
    const { store, sender } = this.d;
    const answer = (alert?: string) => sender.call('answerCallbackQuery', { callback_query_id: q.id, ...(alert ? { text: alert, show_alert: true } : {}) }).catch(() => {});
    const group = store.staff().group;
    if (group === null || q.message?.chat.id !== group || !this.isStaff(q.from.id)) { logLine('staff.refused', { why: 'not-staff' }); await answer('Only staff of the paired group can do this.'); return true; }
    const h = store.all().find((x) => x.key === m[2]);
    if (!h) { logLine('staff.refused', { why: 'closed' }); await answer('This conversation is no longer handed to staff.'); return true; }
    if (m[1] === 'take') {
      if (h.state !== 'asked') { logLine('staff.refused', { why: 'taken' }); await answer('Someone already took this conversation.'); return true; }
      const taken: Handoff = { ...h, state: 'taken', takenBy: q.from.id, lastAt: Date.now() };
      store.save(taken);
      await answer();
      await sender.call('editMessageReplyMarkup', { chat_id: group, message_id: h.header, reply_markup: { inline_keyboard: [[{ text: 'End', callback_data: `end:${h.key}` }]] } }).catch(() => {});
      const ids = await sender.send(group, `Taken by ${flat(q.from.first_name ?? 'staff', NAME_CHARS)}. Reply to these messages to answer the visitor, and tap End to give the conversation back to the bot.`, { replyTo: h.header }).catch(() => [] as number[]);
      this.update(h.conversationId, (now) => ({ ...now, messageIds: [...now.messageIds, ...ids] }));
      const joined = this.visitorLine(h.chatId, 'joined');
      if (joined) await sender.send(h.chatId, joined).catch(() => {});
      this.d.usage.change((u) => { u.handoffs.taken += 1; });
      logLine('handoff.taken', { conversation: h.conversationId });
      return true;
    }
    if (h.state !== 'taken') { logLine('staff.refused', { why: 'not-taken' }); await answer('Tap Take first.'); return true; }
    await answer();
    await this.close(h, 'back');
    return true;
  }

  // A visitor's message while the desk holds the conversation goes to the group, never to a model.
  async relay(conversationId: string, text: string): Promise<'relayed' | 'limited' | null> {
    const h = this.d.store.get(conversationId);
    const group = this.d.store.staff().group;
    if (!h || group === null) return null;
    if (this.relayRate.hit(conversationId).limited) { logLine('telegram.refused', { why: 'relay-limit', conversation: conversationId }); return 'limited'; }
    const clean = cleanMessage(text.slice(0, this.d.config.handoffMessageChars));
    const ids = await this.d.sender.send(group, visitorLine(h.pseudonym, clean, this.d.config.handoffMessageChars), { replyTo: h.header }).catch(() => [] as number[]);
    this.d.conversations.addTurn(conversationId, 'user', clean);
    this.update(conversationId, (now) => ({ ...now, messageIds: [...now.messageIds, ...ids] }));
    return 'relayed';
  }

  // /new or /forget: the visitor left, so the group is told and the handoff closes without an exit.
  async ended(conversationId: string): Promise<void> {
    const h = this.d.store.get(conversationId);
    if (!h) return;
    this.d.store.remove(conversationId);
    logLine('handoff.ended', { conversation: conversationId, by: 'visitor' });
    await this.note(h, 'The visitor ended the conversation.');
  }

  private async note(h: Handoff, text: string): Promise<void> {
    const group = this.d.store.staff().group;
    if (group === null) return;
    await this.d.sender.call('editMessageReplyMarkup', { chat_id: group, message_id: h.header, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    await this.d.sender.send(group, `Visitor ${h.pseudonym}: ${text}`, { replyTo: h.header }).catch(() => {});
  }

  private async close(h: Handoff, port: 'back' | 'timeout'): Promise<void> {
    this.d.store.remove(h.conversationId);
    this.d.usage.change((u) => { u.handoffs[port] += 1; });
    logLine(port === 'back' ? 'handoff.ended' : 'handoff.timeout', { conversation: h.conversationId });
    await this.note(h, port === 'back' ? 'handed back to the bot.' : 'nobody took it in time; handed back to the bot.');
    const locale = this.d.locale(h.chatId);
    const line = this.d.texts.handoff(locale, port === 'back' ? 'left' : 'nobody');
    const reply = await this.d.conversations.leave(h.conversationId, port).catch(() => null);
    if (reply) await this.d.deliver(h.chatId, locale, reply, line).catch(() => {});
    else if (line) await this.d.sender.send(h.chatId, line).catch(() => {});
  }

  forget(chatId: number): void { this.d.store.forgetChat(chatId); }

  async sweep(now = Date.now()): Promise<void> {
    for (const listed of this.d.store.all()) {
      const h = this.d.store.get(listed.conversationId);
      if (!h) continue;
      if (!this.d.conversations.read(h.conversationId)) { this.d.store.remove(h.conversationId); continue; }
      if (h.state === 'asked' && now >= h.deadline) await this.close(h, 'timeout');
      else if (h.state === 'taken' && now - h.lastAt >= this.d.config.handoffIdleMs) await this.close(h, 'back');
    }
  }

  pair(): { code: string; expiresAt: number } {
    const code = issueCode(this.d.store, this.d.config);
    return { code, expiresAt: this.d.store.staff().pending!.expiresAt };
  }

  // Unpairing ends every open handoff by timeout, then the bot leaves the group.
  async unpair(): Promise<boolean> {
    const group = this.d.store.staff().group;
    for (const h of this.d.store.all()) await this.close(h, 'timeout');
    this.d.store.saveStaff({ group: null, pending: null });
    if (group === null) return false;
    await this.d.sender.call('leaveChat', { chat_id: group }).catch(() => {});
    logLine('staff.unpaired');
    return true;
  }
}
