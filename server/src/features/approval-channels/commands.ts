import type { Audit } from '../../shared/audit.ts';
import { redactSecrets } from '../../shared/redact.ts';
import type { TelegramApi, TelegramUpdate } from '../../shared/telegram-api.ts';
import { clean } from './channel-card.ts';
import type { ChannelCard } from './port.ts';
import type { TelegramLink } from './telegram-link.ts';
import type { Lines } from './texts.ts';

// Text already proven to come from the paired user in the paired private chat.
export interface PairedText { text: string; sentAt: number }
export interface ChatReply { text: string; ask?: ChannelCard }
export type TextHandler = (m: PairedText) => Promise<ChatReply | null>;

export interface CommandDeps {
  api: TelegramApi;
  link: TelegramLink;
  audit: Audit;
  lines: () => Lines;
  pause: () => void;
  // Null while talking with ERZA from the chat is off.
  handler: () => TextHandler | null;
  ask: (card: ChannelCard) => Promise<void>;
  helpEveryMs: number;
  refusedAuditMs: number;
  warn: (line: string) => void;
  now?: () => number;
}

const COMMAND = /^\/(help|pause)(?:@[A-Za-z0-9_]+)?\s*$/i;
const MAX_SENT = 4000;

// Every text other than /start: the paired account gets /help, /pause and, when it is on, ERZA; anyone else gets nothing.
export class TelegramCommands {
  private readonly d: CommandDeps;
  private lastHelp = -Infinity;
  private lastRefusedAudit = -Infinity;
  private busy = false;
  constructor(deps: CommandDeps) { this.d = deps; }

  private now(): number { return this.d.now?.() ?? Date.now(); }
  private note(action: string, outcome: string, detail = ''): void { this.d.audit({ actor: outcome === 'refused' ? 'app' : 'person', area: 'approvals', action, detail, outcome }); }
  private reply(chat: number, text: string): Promise<unknown> {
    return this.d.api.call('sendMessage', { chat_id: chat, text: clean(redactSecrets(text).text, MAX_SENT), disable_web_page_preview: true });
  }

  async handle(m: NonNullable<TelegramUpdate['message']>): Promise<void> {
    const who = this.d.link.paired();
    const text = m.text ?? '';
    if (!who || m.chat.type !== 'private' || !m.from || m.from.is_bot || String(m.from.id) !== who.userId || String(m.chat.id) !== who.chatId) {
      const t = this.now();
      if (t - this.lastRefusedAudit >= this.d.refusedAuditMs) { this.lastRefusedAudit = t; this.note('telegram text refused', 'refused', 'not the paired account'); }
      return;
    }
    const t = this.d.lines();
    const command = COMMAND.exec(text.trim())?.[1]?.toLowerCase();
    if (command === 'pause') {
      if (!this.d.link.paused()) { this.d.pause(); this.note('telegram paused', 'paused'); }
      await this.reply(m.chat.id, t('paused'));
      return;
    }
    if (command === 'help') { await this.reply(m.chat.id, this.d.handler() && !this.d.link.paused() ? `${t('help')}\n\n${t('helpChat')}` : t('help')); return; }
    if (this.d.link.paused()) { await this.once(m.chat.id, t('paused'), 'paused'); return; }
    const handler = this.d.handler();
    if (!handler) { await this.once(m.chat.id, t('help'), 'help'); return; }
    if (this.busy) { await this.reply(m.chat.id, t('busy')); return; }
    this.busy = true;
    // Answered in the background: a slow answer must not hold the taps behind it.
    void this.converse(handler, m.chat.id, { text, sentAt: m.date * 1000 }).finally(() => { this.busy = false; });
  }

  private async once(chat: number, line: string, outcome: string): Promise<void> {
    const t = this.now();
    if (t - this.lastHelp < this.d.helpEveryMs) return;
    this.lastHelp = t;
    this.note('telegram text', outcome);
    await this.reply(chat, line);
  }

  private async converse(handler: TextHandler, chat: number, m: PairedText): Promise<void> {
    try {
      const answer = await handler(m);
      if (this.d.link.paused()) return;
      if (!answer) { await this.reply(chat, this.d.lines()('help')); return; }
      await this.reply(chat, answer.text);
      if (answer.ask && !this.d.link.paused()) await this.d.ask(answer.ask);
    } catch (e) { this.d.warn(`Telegram: ${e instanceof Error ? e.message : String(e)}`); }
  }
}
