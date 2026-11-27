import type { InboxItem, InboxResponse } from '../../../../../contracts/inbox.ts';
import { IdleGate } from '../../../shared/idle-gate.ts';
import type { Subscribers } from './subscribers.ts';

// The first look only learns what is already waiting; each later look starts the workflows that listen for the kind of every new item.
export class InboxTrigger {
  private seen: Set<string> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private checking = false;
  private readonly gate: IdleGate;
  private readonly subscribers: Subscribers;
  private readonly read: () => Promise<InboxResponse>;
  private readonly warn: (line: string) => void;

  constructor(deps: { subscribers: Subscribers; read: () => Promise<InboxResponse>; warn: (line: string) => void; idleMs?: number }) { this.gate = new IdleGate(deps.idleMs ?? 0); this.subscribers = deps.subscribers; this.read = deps.read; this.warn = deps.warn; }

  poke(): void { this.gate.poke(); }

  start(everyMs: number): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.check(), everyMs);
    this.timer.unref();
    void this.check();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async check(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try { await this.look(); } finally { this.checking = false; }
  }

  private async look(): Promise<void> {
    const listening = await this.subscribers.of('trigger.inbox');
    if (!listening.length) { this.seen = null; this.gate.poke(); return; }
    if (!this.gate.due()) return;
    let items: InboxItem[];
    try { items = (await this.read()).items; } catch (e) { this.warn(`Inbox triggers: the inbox could not be read: ${(e as Error).message}`); return; }
    const fresh = this.seen ? items.filter((i) => !this.seen!.has(i.id)) : [];
    this.seen = new Set(items.map((i) => i.id));
    if (!fresh.length) return;
    for (const item of fresh) {
      for (const s of listening.filter((x) => (x.config.kinds as string[]).includes(item.kind))) {
        await this.subscribers.start(s.workflowId, { id: item.id, kind: item.kind, title: item.title, detail: item.detail, projectId: item.projectId }, `inbox:${item.id}`, `inbox:${s.workflowId}:${item.id}`, undefined, undefined, item.projectId);
      }
    }
  }
}
