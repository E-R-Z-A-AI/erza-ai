import type { EventBus } from './bus.ts';

export interface HeadWatchEnv {
  projects: () => { id: string; path: string }[];
  head: (folder: string) => Promise<string | null>;
  intervalMs: number;
}

// The first look at a project only records where HEAD is; a move is reported from then on.
export class HeadWatcher {
  private readonly env: HeadWatchEnv;
  private readonly bus: EventBus;
  private readonly seen = new Map<string, string>();
  private timer: NodeJS.Timeout | null = null;
  private checking = false;

  constructor(env: HeadWatchEnv, bus: EventBus) { this.env = env; this.bus = bus; }

  start(): void {
    if (this.timer || this.env.intervalMs <= 0) return;
    this.timer = setInterval(() => void this.check(), this.env.intervalMs);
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
    try {
      const projects = this.env.projects();
      const live = new Set(projects.map((p) => p.id));
      for (const id of this.seen.keys()) if (!live.has(id)) this.seen.delete(id);
      for (const p of projects) {
        const to = await this.env.head(p.path).catch(() => null);
        if (!to) continue;
        const from = this.seen.get(p.id);
        this.seen.set(p.id, to);
        if (from !== undefined && from !== to) this.bus.emit({ name: 'git-head-moved', projectId: p.id, from, to });
      }
    } finally { this.checking = false; }
  }
}
