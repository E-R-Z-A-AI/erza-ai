import type { TelegramUpdate } from '../../../../../shared/telegram-api.ts';
import type { Conversations, Caller, ChatReply } from '../../chat/conversations.ts';
import { keyedHash, logLine } from '../../chat/log.ts';
import type { Usage } from '../../chat/usage.ts';
import type { RunnerConfig } from '../../config.ts';
import { HttpError, RateWindow } from '../../http/limits.ts';
import type { ChatLinks } from './chats.ts';
import type { Sender } from './sender.ts';
import { localeOf, type Texts, type VisitorLine } from './texts.ts';

type Message = NonNullable<TelegramUpdate['message']>;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const TERMINAL = ['finished', 'failed'];

// What the staff desk does with a visitor's chat while a person is on it.
export interface VisitorDesk {
  // relayed: staff got it; limited: the handoff's relay rate is spent; null: no handoff is open.
  relay(conversationId: string, text: string): Promise<'relayed' | 'limited' | null>;
  ended(conversationId: string): Promise<void>;
  forget(chatId: number): void;
}

export interface VisitorDeps { conversations: Conversations; chats: ChatLinks; sender: Sender; texts: Texts; usage: Usage; config: RunnerConfig }

export const callerOf = (chatId: number, name?: string): Caller => ({ sid: `tg:${chatId}`, address: `tg:${chatId}`, channel: 'telegram', ...(name ? { name } : {}) });

const withSources = (r: ChatReply): string => {
  const sources = r.citations.map((c, i) => `[${i + 1}] ${c.title}`).filter((l, i, all) => all.indexOf(l) === i);
  return [r.reply ?? '', sources.join('\n')].filter(Boolean).join('\n\n');
};

// One private chat is one visitor: the chat id is the source for every limit, and the only way to name a conversation.
export class Visitor {
  private readonly d: VisitorDeps;
  private readonly perChat: RateWindow;
  private readonly newChats: RateWindow;
  private readonly noticed = new Map<number, number>();
  desk: VisitorDesk | null = null;

  constructor(deps: VisitorDeps) {
    this.d = deps;
    this.perChat = new RateWindow(MINUTE_MS, deps.config.ratePerAddress);
    this.newChats = new RateWindow(HOUR_MS, deps.config.telegram.newChatsPerHour);
  }

  private say(chatId: number, text: string | null): Promise<unknown> { return text ? this.d.sender.send(chatId, text) : Promise.resolve(); }

  // Fixed refusals go out at most once per gap, so a flood is never answered line for line.
  private notice(chatId: number, locale: string, key: VisitorLine): Promise<unknown> {
    const now = Date.now();
    if (now - (this.noticed.get(chatId) ?? -Infinity) < this.d.config.telegram.noticeGapMs) return Promise.resolve();
    this.noticed.set(chatId, now);
    return this.say(chatId, this.d.texts.line(locale, key));
  }

  private limited(chatId: number): void {
    this.d.usage.change((c) => { c.limited += 1; });
    logLine('telegram.refused', { why: 'limit', chat: keyedHash(String(chatId)) });
  }

  async handle(m: Message): Promise<void> {
    const chatId = m.chat.id;
    const { chats, texts, conversations } = this.d;
    const link = chats.get(chatId);
    const text = typeof m.text === 'string' ? m.text : null;
    const locale = localeOf(texts.locales, text ?? '', link?.locale);
    if (this.perChat.hit(String(chatId)).limited) { this.limited(chatId); return void (await this.notice(chatId, locale, 'busy')); }
    if (text === null) {
      logLine('telegram.refused', { why: 'media', chat: keyedHash(String(chatId)) });
      return void (await this.notice(chatId, locale, 'textOnly'));
    }
    const command = /^\/([a-z]+)(?:@\w+)?(?:\s|$)/i.exec(text)?.[1]?.toLowerCase();
    if (command === 'start') return void (await this.say(chatId, `${texts.line(locale, 'greeting')}\n\n${texts.line(locale, 'disclosure')}`));
    if (command === 'help') return void (await this.say(chatId, texts.line(locale, 'help')));
    if (command === 'new' || command === 'forget') {
      if (link) {
        await this.desk?.ended(link.conversationId);
        if (command === 'forget') conversations.erase(link.conversationId);
        else try { conversations.finish(callerOf(chatId), link.conversationId); } catch { /* already gone */ }
        chats.drop(chatId);
      }
      if (command === 'forget') this.desk?.forget(chatId);
      return void (await this.say(chatId, texts.line(locale, command === 'forget' ? 'forgotten' : 'ended')));
    }
    const relayed = link && this.desk ? await this.desk.relay(link.conversationId, text) : null;
    if (relayed === 'limited') { this.limited(chatId); return void (await this.notice(chatId, locale, 'busy')); }
    if (relayed && link) { chats.set(chatId, { ...link, lastAt: Date.now(), locale }); return; }
    if (!link && this.newChats.hit('all').limited) { this.limited(chatId); return void (await this.notice(chatId, locale, 'busy')); }

    let reply: ChatReply;
    try {
      reply = await this.d.sender.typing(chatId, conversations.message(callerOf(chatId, m.from?.first_name), text, link?.conversationId, undefined, { human: command === 'human' }));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 413) return void (await this.notice(chatId, locale, 'tooLong'));
      if (status === 503) return void (await this.notice(chatId, locale, 'dayCap'));
      if (status === 429 || (status === 409 && !/ended/.test((e as Error).message))) return void (await this.notice(chatId, locale, 'busy'));
      chats.drop(chatId);
      return void (await this.say(chatId, texts.line(locale, 'ended')));
    }
    if (TERMINAL.includes(reply.status)) chats.drop(chatId);
    else chats.set(chatId, { conversationId: reply.conversationId, lastAt: Date.now(), locale });
    await this.deliver(chatId, locale, reply);
  }

  // What the workflow said, with the handoff line that belongs to it.
  async deliver(chatId: number, locale: string, reply: ChatReply, before: string | null = null): Promise<void> {
    const texts = this.d.texts;
    if (before) await this.say(chatId, before);
    if (reply.handoff === 'unavailable') await this.say(chatId, texts.handoff(locale, 'unavailable'));
    const body = withSources(reply);
    if (body) await this.say(chatId, body);
    else if (reply.failure) await this.say(chatId, texts.line(locale, 'ended'));
    if (reply.handoff === 'open') await this.say(chatId, texts.handoff(locale, 'asked'));
  }
}
