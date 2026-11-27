import { TelegramError, type TelegramApi, type TelegramUpdate } from './telegram-api.ts';

export interface PollerSettings { pauseMs: number; seconds: number; backoffMaxMs: number; idleWaitMs?: number }
export type PollerProblem = 'token-refused' | 'conflict' | null;

export interface PollerDeps {
  api: TelegramApi;
  handle: (u: TelegramUpdate) => Promise<void>;
  active: () => boolean;
  offset: { load: () => number; save: (next: number) => void };
  settings: PollerSettings;
  warn: (line: string) => void;
  tick?: () => void;
}

const REFUSED = 'Telegram refused the bot token (401).';
const CONFLICT = 'Telegram: another program is reading updates for this bot token (409).';

// Long polling: the caller asks Telegram for news, so it needs no public address. It runs while active, and backs off when Telegram fails.
export class TelegramPoller {
  private readonly d: PollerDeps;
  private readonly tick: () => void;
  private offset = 0;
  private stopped = true;
  private failures = 0;
  private quick = 0;
  private heard = 0;
  private poked = false;
  private trouble: PollerProblem = null;
  private timer: NodeJS.Timeout | null = null;
  private wake: (() => void) | null = null;
  private inflight: AbortController | null = null;
  // Set only by stop(), unlike stopped, which is also true before the first start.
  private closing = false;

  constructor(deps: PollerDeps) { this.d = deps; this.tick = deps.tick ?? (() => {}); }

  problem(): PollerProblem { return this.trouble; }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.closing = false;
    this.poked = false;
    this.trouble = null;
    this.failures = 0;
    this.offset = this.d.offset.load();
    void this.loop();
  }

  // A new token was saved: try again from the start.
  resume(): void { this.trouble = null; this.start(); this.offset = this.d.offset.load(); this.poked = true; this.wake?.(); }

  stop(): void {
    this.stopped = true;
    this.closing = true;
    if (this.timer) clearTimeout(this.timer);
    this.inflight?.abort();
    this.wake?.();
  }

  private pause(ms: number): Promise<void> {
    if (this.poked) { this.poked = false; return Promise.resolve(); }
    return new Promise((resolve) => { this.wake = resolve; this.timer = setTimeout(resolve, ms); this.timer.unref(); });
  }

  async once(): Promise<boolean> {
    if (!this.d.active()) return false;
    const call = new AbortController();
    this.inflight = call;
    let updates: TelegramUpdate[];
    try { updates = await this.d.api.updates(this.offset, this.d.settings.seconds, call.signal); } finally { this.inflight = null; }
    this.heard = updates.length;
    for (const u of updates) {
      if (this.closing) break;
      this.offset = Math.max(this.offset, u.update_id + 1);
      await this.d.handle(u).catch((e: unknown) => this.d.warn(`Telegram: ${e instanceof Error ? e.message : String(e)}`));
    }
    if (updates.length) this.d.offset.save(this.offset);
    return true;
  }

  // A long poll that comes back empty and early is a proxy or stub that does not hold the request: wait longer each time instead of asking again at once.
  private afterPoll(tookMs: number): number {
    const s = this.d.settings;
    if (s.seconds <= 0 || this.heard > 0 || tookMs >= (s.seconds * 1000) / 2) { this.quick = 0; return s.pauseMs; }
    this.quick += 1;
    return Math.min(s.backoffMaxMs, s.pauseMs * 2 ** Math.min(this.quick, 20));
  }

  private delayAfter(e: unknown): number {
    const s = this.d.settings;
    this.failures += 1;
    const backoff = Math.min(s.backoffMaxMs, s.pauseMs * 2 ** Math.min(this.failures, 20));
    return e instanceof TelegramError && e.retryAfterMs !== null ? Math.max(e.retryAfterMs, s.pauseMs) : backoff;
  }

  private async loop(): Promise<void> {
    let lastWarn = '';
    while (!this.stopped) {
      let wait = this.d.settings.pauseMs;
      const began = Date.now();
      try {
        const polled = await this.once();
        this.failures = 0; lastWarn = '';
        if (polled) this.trouble = null;
        wait = polled ? this.afterPoll(Date.now() - began) : this.d.settings.idleWaitMs ?? this.d.settings.pauseMs;
      } catch (e) {
        if (this.stopped && !(e instanceof TelegramError && e.status === 401)) return;
        if (e instanceof TelegramError && e.status === 401) {
          this.trouble = 'token-refused'; this.stopped = true;
          this.d.warn(REFUSED);
          return;
        }
        const conflict = e instanceof TelegramError && e.status === 409;
        const line = conflict ? CONFLICT : `Telegram: ${e instanceof Error ? e.message : String(e)}`;
        if (line !== lastWarn) this.d.warn(line);
        lastWarn = line;
        if (conflict) this.trouble = 'conflict';
        wait = conflict ? this.d.settings.backoffMaxMs : this.delayAfter(e);
      }
      this.tick();
      await this.pause(wait);
    }
  }
}
