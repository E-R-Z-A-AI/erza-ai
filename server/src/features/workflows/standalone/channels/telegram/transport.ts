import fs from 'node:fs';
import path from 'node:path';
import { TelegramApi, TelegramError, type TelegramUpdate } from '../../../../../shared/telegram-api.ts';
import { TelegramPoller } from '../../../../../shared/telegram-poller.ts';
import type { Conversations } from '../../chat/conversations.ts';
import { keyedHash, logLine } from '../../chat/log.ts';
import type { Usage } from '../../chat/usage.ts';
import type { RunnerConfig } from '../../config.ts';
import { replaceFile } from '../../store.ts';
import { ChatLinks } from './chats.ts';
import { pinBot } from './pin.ts';
import { Sender } from './sender.ts';
import type { Texts } from './texts.ts';
import { Visitor, type VisitorDesk } from './visitor.ts';

type Message = NonNullable<TelegramUpdate['message']>;
type Callback = NonNullable<TelegramUpdate['callback_query']>;

// The staff desk's side of the bot: its one group and its buttons.
export interface StaffSide extends VisitorDesk {
  group(m: Message): Promise<boolean>;
  callback(q: Callback): Promise<boolean>;
  sweep(): Promise<void>;
}

export interface TransportDeps { config: RunnerConfig; stateDir: string; fetchFn: typeof fetch; texts: Texts; conversations: Conversations; usage: Usage; allowBotChange: boolean }

const REASONS = { 'token-refused': 'telegram token refused', conflict: 'telegram conflict' } as const;

// The client's bot: polls Telegram through the bundle's egress, and turns each update into the call the HTTP route makes.
export class TelegramTransport {
  readonly api: TelegramApi;
  readonly sender: Sender;
  readonly chats: ChatLinks;
  readonly visitor: Visitor;
  private readonly d: TransportDeps;
  private readonly poller: TelegramPoller;
  private readonly offsetFile: string;
  private staff: StaffSide | null = null;
  private trouble: string | null = null;

  constructor(deps: TransportDeps) {
    this.d = deps;
    const t = deps.config.telegram;
    const token = t.token;
    this.api = new TelegramApi(async () => token, deps.fetchFn, { baseUrl: t.apiUrl, timeoutMs: t.apiTimeoutMs });
    this.sender = new Sender(this.api, t);
    this.chats = new ChatLinks(deps.stateDir);
    this.offsetFile = path.join(deps.stateDir, 'telegram', 'offset.json');
    this.visitor = new Visitor({ conversations: deps.conversations, chats: this.chats, sender: this.sender, texts: deps.texts, usage: deps.usage, config: deps.config });
    this.poller = new TelegramPoller({
      api: this.api, handle: (u) => this.handle(u), active: () => this.trouble === null,
      offset: {
        load: () => { try { return (JSON.parse(fs.readFileSync(this.offsetFile, 'utf8')) as { offset: number }).offset; } catch { return 0; } },
        save: (next) => replaceFile(this.offsetFile, JSON.stringify({ offset: next })),
      },
      settings: { pauseMs: t.pollPauseMs, seconds: t.pollSeconds, backoffMaxMs: t.backoffMaxMs },
      warn: (line) => logLine(line.includes('(409)') ? 'telegram.conflict' : line.includes('(401)') ? 'telegram.refused' : 'telegram.error', line.includes('(401)') ? { why: 'token' } : {}),
    });
  }

  attach(staff: StaffSide): void { this.staff = staff; this.visitor.desk = staff; }

  // Readiness words; no call to Telegram is made to answer them.
  problem(): string | null {
    const p = this.poller.problem();
    return this.trouble ?? (p ? REASONS[p] : null);
  }

  async start(): Promise<void> {
    let me: { id: number };
    try { me = await this.api.call<{ id: number }>('getMe', {}); } catch (e) {
      if (e instanceof TelegramError && e.status === 401) { this.trouble = REASONS['token-refused']; logLine('telegram.refused', { why: 'token' }); return; }
      logLine('telegram.error');
      setTimeout(() => { void this.start(); }, this.d.config.telegram.backoffMaxMs).unref();
      return;
    }
    if (!pinBot(this.d.stateDir, me.id, this.d.allowBotChange)) { this.trouble = 'telegram bot changed'; logLine('telegram.refused', { why: 'bot' }); return; }
    logLine('telegram.started');
    this.poller.start();
  }

  stop(): void { this.poller.stop(); }

  async sweep(): Promise<void> {
    this.chats.prune((id) => this.d.conversations.read(id) !== null);
    await this.staff?.sweep();
  }

  async handle(u: TelegramUpdate): Promise<void> {
    const q = u.callback_query;
    if (q) {
      if (!(await this.staff?.callback(q))) await this.api.call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
      return;
    }
    const m = u.message;
    if (!m || m.from?.is_bot) { if (m?.from?.is_bot) logLine('telegram.refused', { why: 'bot-sender' }); return; }
    if (m.chat.type === 'private') return this.visitor.handle(m);
    if (await this.staff?.group(m)) return;
    logLine('telegram.left', { chat: keyedHash(String(m.chat.id)) });
    await this.api.call('leaveChat', { chat_id: m.chat.id }).catch(() => {});
  }
}
