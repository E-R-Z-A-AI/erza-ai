import type { NoticeKind } from '../../shared/config/approval-channels.ts';
import { redactSecrets } from '../../shared/redact.ts';
import { clean } from './channel-card.ts';
import type { ApprovalChannel } from './port.ts';
import type { LineKey, Lines } from './texts.ts';

export type ActivityWhat = 'started' | 'finished' | 'failed' | 'cancelled' | 'moved';
export interface Activity { kind: NoticeKind; what: ActivityWhat; title: string; status?: string; projectId: string | null; project: string | null }

export interface NoticeDeps {
  channel: ApprovalChannel;
  kinds: () => readonly NoticeKind[];
  perHour: () => number;
  muted: (projectId: string | null) => boolean;
  lines: () => Lines;
  warn: (line: string) => void;
  now?: () => number;
}

const HOUR = 3_600_000;
const shown = (text: string) => clean(redactSecrets(text).text, 100);

// One line per piece of news, at most perHour an hour; the rest are counted into the next line, none is dropped silently.
// shortcut: a held count waits for the next news rather than a timer; add a flush timer if quiet hours ever hide it too long.
export class ChannelNotices {
  private readonly d: NoticeDeps;
  private sent: number[] = [];
  private held = 0;
  constructor(deps: NoticeDeps) { this.d = deps; }

  line(a: Activity): string {
    const t = this.d.lines();
    const line = t(`notice.${a.kind}.${a.what}` as LineKey, { title: shown(a.title), status: shown(a.status ?? '') });
    return a.project ? t('notice.project', { line, project: shown(a.project) }) : line;
  }

  async tell(a: Activity): Promise<void> {
    if (!this.d.kinds().includes(a.kind) || this.d.muted(a.projectId) || !(await this.d.channel.ready())) return;
    const t = this.d.now?.() ?? Date.now();
    this.sent = this.sent.filter((x) => t - x < HOUR);
    if (this.sent.length >= this.d.perHour()) { this.held += 1; return; }
    const text = this.held ? `${this.line(a)}\n${this.d.lines()('notice.folded', { n: this.held })}` : this.line(a);
    this.sent.push(t);
    const folded = this.held;
    this.held = 0;
    await this.d.channel.notice(text).catch((e: unknown) => { this.held += folded; this.d.warn(`Telegram notices: ${e instanceof Error ? e.message : String(e)}`); });
  }
}
