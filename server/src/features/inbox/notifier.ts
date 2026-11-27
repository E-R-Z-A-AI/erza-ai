import { IdleGate } from '../../shared/idle-gate.ts';
import { INBOX_KIND_WORDS, INBOX_KINDS, type InboxItem, type InboxResponse } from '../../../../contracts/api.ts';

export interface Note { title: string; message: string }
export interface NotifyTarget { url: string; format: 'text' | 'json'; timeoutMs: number }

// Counts by kind only: an item's own text (a memory, a command) never leaves the machine.
export function noteFor(items: InboxItem[]): Note {
  const parts = INBOX_KINDS.flatMap((k) => {
    const n = items.filter((i) => i.kind === k).length;
    return n ? [`${n} ${INBOX_KIND_WORDS[k][n === 1 ? 0 : 1]}`] : [];
  });
  return { title: 'ERZA', message: `${items.length} new in ERZA's Inbox: ${parts.join(', ')}.` };
}

// text: the message as the body and a Title header (ntfy). json: text and content keys as well (Slack, Discord).
export async function send(target: NotifyTarget, note: Note, fetchFn: typeof fetch): Promise<void> {
  const json = target.format === 'json';
  const res = await fetchFn(target.url, {
    method: 'POST',
    redirect: 'manual',
    headers: json ? { 'content-type': 'application/json' } : { 'content-type': 'text/plain; charset=utf-8', title: note.title },
    body: json ? JSON.stringify({ title: note.title, message: note.message, text: note.message, content: note.message }) : note.message,
    signal: AbortSignal.timeout(target.timeoutMs),
  });
  if (!res.ok) throw new Error(`the notification address answered ${res.status}`);
}

// What waited at the first look is known already; each later look tells what is new since.
export class InboxNotifier {
  private seen: Set<string> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private checking = false;
  private readonly gate: IdleGate;
  private readonly read: () => Promise<InboxResponse>;
  private readonly tell: (note: Note) => Promise<void>;
  private readonly warn: (line: string) => void;

  constructor(deps: { read: () => Promise<InboxResponse>; tell: (note: Note) => Promise<void>; warn: (line: string) => void; idleMs?: number }) {
    this.gate = new IdleGate(deps.idleMs ?? 0);
    this.read = deps.read;
    this.tell = deps.tell;
    this.warn = deps.warn;
  }

  poke(): void { this.gate.poke(); }

  start(everyMs: number): void {
    if (this.timer) return;
    this.timer = setInterval(() => { if (this.gate.due()) void this.check(); }, everyMs);
    this.timer.unref();
    void this.check();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try { await this.look(); } finally { this.checking = false; }
  }

  private async look(): Promise<void> {
    let items: InboxItem[];
    try { items = (await this.read()).items; } catch (error) { this.warn(`Inbox notifications: the inbox could not be read: ${(error as Error).message}`); return; }
    const fresh = this.seen ? items.filter((i) => !this.seen!.has(i.id)) : [];
    // A send that failed is not retried: the next new item brings the person to the inbox anyway.
    this.seen = new Set(items.map((i) => i.id));
    if (!fresh.length) return;
    try { await this.tell(noteFor(fresh)); } catch (error) { this.warn(`Inbox notifications: ${(error as Error).message}`); }
  }
}
