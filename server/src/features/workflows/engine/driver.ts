import { randomUUID } from 'node:crypto';
import { TERMINAL } from './port.ts';
import type { RunStore } from './run-store.ts';

export interface DriverDeps {
  runs: RunStore;
  leaseMs: number;
  maxDrivers?: number;
  work: (id: string, ctl: AbortController) => Promise<void>;
  // Whether the run has more to do once this process let go of it.
  more: (id: string) => Promise<boolean>;
}

// Holds a run's lease while one process drives it, renews it, and starts over if work arrived meanwhile. Shared by every adapter.
export class Driver {
  private readonly d: DriverDeps;
  private readonly owner = randomUUID();
  private readonly live = new Map<string, AbortController>();
  private readonly driving = new Map<string, Promise<void>>();
  private readonly again = new Set<string>();
  private readonly missed = new Map<string, number>();
  private readonly queue: string[] = [];
  private active = 0;

  constructor(deps: DriverDeps) { this.d = deps; }

  abort(id: string): void { this.live.get(id)?.abort(); }

  signalOf(id: string): AbortController | undefined { return this.live.get(id); }

  // Settles when no run is being driven by this process.
  async idle(): Promise<void> { while (this.driving.size || this.queue.length) { if (this.driving.size) await Promise.all([...this.driving.values()]); else await new Promise((r) => setImmediate(r)); } }

  // Past maxDrivers the rest wait their turn, so a restart with thousands of open runs does not start them all at once.
  kick(id: string): void {
    if (this.driving.has(id)) { this.again.add(id); return; }
    if (this.queue.includes(id)) return;
    if (this.active >= (this.d.maxDrivers ?? Infinity)) { this.queue.push(id); return; }
    this.active += 1;
    const done = this.drive(id)
      .catch(async (e) => { await this.d.runs.commit(id, { finish: { status: 'failed', failure: e instanceof RangeError ? 'A value in this run is nested too deeply to process.' : e instanceof Error ? e.message : String(e) } }).catch(() => {}); })
      .finally(() => {
        this.driving.delete(id);
        this.active -= 1;
        if (this.again.delete(id)) this.kick(id);
        const next = this.queue.shift();
        if (next !== undefined) this.kick(next);
      });
    this.driving.set(id, done);
  }

  private async drive(id: string): Promise<void> {
    const { runs, leaseMs } = this.d;
    for (;;) {
      if (!(await runs.claimLease(id, this.owner, leaseMs))) { this.retryAfterLease(id); return; }
      this.missed.delete(id);
      const ctl = new AbortController();
      this.live.set(id, ctl);
      const beat = setInterval(() => void this.heartbeat(id, ctl).catch(() => {}), Math.max(10, leaseMs / 3));
      beat.unref?.();
      try { await this.d.work(id, ctl); } finally { clearInterval(beat); this.live.delete(id); await runs.releaseLease(id, this.owner); }
      if (!(await this.d.more(id))) return;
    }
  }

  // A lease left by a process that died still holds for its term; a wake-up refused now would otherwise wait for nothing.
  private retryAfterLease(id: string): void {
    const tries = this.missed.get(id) ?? 0;
    if (tries >= 3) { this.missed.delete(id); return; }
    this.missed.set(id, tries + 1);
    setTimeout(() => this.kick(id), this.d.leaseMs + 25).unref?.();
  }

  private async heartbeat(id: string, ctl: AbortController): Promise<void> {
    const run = await this.d.runs.get(id);
    if (!run || TERMINAL.includes(run.status) || !(await this.d.runs.claimLease(id, this.owner, this.d.leaseMs))) ctl.abort();
  }
}
