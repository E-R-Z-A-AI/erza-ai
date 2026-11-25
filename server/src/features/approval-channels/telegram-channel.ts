import type { Audit } from '../../shared/audit.ts';
import type { RateLimiter } from '../../shared/rate-limit.ts';
import type { TelegramApi, TelegramUpdate } from '../../shared/telegram-api.ts';
import type { ApprovalAnswers } from './answers.ts';
import { labelOf } from './channel-card.ts';
import type { TelegramCommands } from './commands.ts';
import type { ApprovalChannel, ChannelCard, Offer } from './port.ts';
import type { SentLog } from './sent-log.ts';
import type { TelegramLink } from './telegram-link.ts';
import { approvalText, confirmText, outcomeText } from './telegram-text.ts';
import { english, type Lines } from './texts.ts';

export const CHANNEL = 'telegram';
const button = (text: string, data: string) => ({ text, callback_data: data });
const refOf = (chat: number | string, message: number) => `${chat}:${message}`;
const split = (ref: string): [string, number] => { const i = ref.lastIndexOf(':'); return [ref.slice(0, i), Number(ref.slice(i + 1))]; };

const START = /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+(\S+))?\s*$/;

export interface TelegramDeps {
  api: TelegramApi; link: TelegramLink; answers: ApprovalAnswers; sent: SentLog; audit: Audit; warn: (line: string) => void;
  outside: (card: ChannelCard) => Promise<ChannelCard>;
  startLimiter: RateLimiter; refusedAuditMs: number; now?: () => number;
  commands?: TelegramCommands; lines?: () => Lines;
}

export class TelegramChannel implements ApprovalChannel {
  readonly id = CHANNEL;
  private readonly d: TelegramDeps;
  private lastRefusedAudit = -Infinity;
  constructor(deps: TelegramDeps) { this.d = deps; }

  private t(): Lines { return this.d.lines?.() ?? english; }

  async ready(): Promise<boolean> { return !!this.d.link.paired() && !this.d.link.paused() && !!(await this.d.link.token()); }

  async send(card: ChannelCard, offer: Offer): Promise<string> {
    const who = this.d.link.paired();
    if (!who) throw new Error('Telegram is not connected.');
    const t = this.t();
    const shown = await this.d.outside(card);
    const blocked = offer.approve ? null : this.d.answers.blockedBy(card);
    const m = await this.d.api.call<{ message_id: number }>('sendMessage', {
      chat_id: who.chatId, text: approvalText(shown, t, blocked ? `${this.d.answers.blockedLine(blocked)}\n${t('approveHere')}` : null), disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[...(offer.approve ? [button(t('approve'), offer.approve)] : []), button(t('reject'), offer.reject)]] },
    });
    return refOf(who.chatId, m.message_id);
  }

  async notice(text: string): Promise<void> {
    const who = this.d.link.paired();
    if (who && !this.d.link.paused()) await this.d.api.call('sendMessage', { chat_id: who.chatId, text, disable_web_page_preview: true });
  }

  async settle(ref: string, label: string | null, outcome: string): Promise<void> {
    const [chat, message] = split(ref);
    await this.d.api.call('editMessageText', { chat_id: chat, message_id: message, text: outcomeText(label, outcome), reply_markup: { inline_keyboard: [] } })
      .catch((e: unknown) => { if (!(e instanceof Error && e.message.includes('not modified'))) throw e; });
  }

  async handle(u: TelegramUpdate): Promise<void> {
    if (u.callback_query) return this.tap(u.callback_query);
    const m = u.message;
    if (!m?.text) return;
    if (m.text.startsWith('/start')) await this.start(m);
    else await this.d.commands?.handle(m);
  }

  private async start(m: NonNullable<TelegramUpdate['message']>): Promise<void> {
    const match = START.exec(m.text ?? '');
    if (m.chat.type !== 'private' || !m.from || !match) return;
    if (this.d.startLimiter.take(String(m.from.id)) > 0) return;
    const now = this.d.link.status();
    if (now.paired || !now.pairingUntil) return;
    const result = match[1] ? this.d.link.claim(match[1], String(m.chat.id), String(m.from.id)) : 'refused';
    const t = this.d.now?.() ?? Date.now();
    if (result === 'refused') {
      if (t - this.lastRefusedAudit < this.d.refusedAuditMs) return;
      this.lastRefusedAudit = t;
    }
    this.d.audit({ actor: result === 'paired' ? 'person' : 'app', area: 'approvals', action: 'telegram connect', detail: result === 'paired' ? 'chat paired' : 'connect code refused', outcome: result });
    if (result === 'paired') await this.d.api.call('sendMessage', { chat_id: m.chat.id, text: this.t()('connected') });
  }

  private async tap(q: NonNullable<TelegramUpdate['callback_query']>): Promise<void> {
    const t = this.t();
    const where = q.message;
    const reply = (text: string) => this.d.api.call('answerCallbackQuery', { callback_query_id: q.id, text }).catch(() => {});
    if (!where || !q.data) { await reply(t('notValid')); return; }
    const result = await this.d.answers.press({ user: String(q.from.id), chat: String(where.chat.id) }, q.data);
    await reply(result.say);
    if (result.kind === 'refused') return;
    const here = refOf(where.chat.id, where.message_id);
    try {
      if (result.kind === 'confirm') {
        await this.d.api.call('sendMessage', { chat_id: where.chat.id, text: confirmText(await this.d.outside(result.card), t), disable_web_page_preview: true, reply_markup: { inline_keyboard: [[button(t('confirm'), result.token)]] } });
        return;
      }
      const text = result.delivered ? t(result.decision === 'approve' ? 'approvedFrom' : 'rejectedFrom') : t('notDelivered');
      const first = this.d.sent.get(CHANNEL, result.card.interruptId);
      for (const ref of new Set([here, first?.ref].filter((r): r is string => !!r))) await this.settle(ref, labelOf(result.card), text).catch((e: unknown) => this.d.warn(`Telegram: ${e instanceof Error ? e.message : String(e)}`));
      this.d.sent.forget(CHANNEL, result.card.interruptId);
    } catch (e) { this.d.warn(`Telegram: ${e instanceof Error ? e.message : String(e)}`); }
  }
}
