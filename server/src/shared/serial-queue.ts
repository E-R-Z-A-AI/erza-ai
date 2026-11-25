export interface SerialQueueOptions {
  onError: (key: string, error: Error) => void;
  timeoutMs?: number;
  // 'tail' skips a job whose key equals the last one waiting; 'all' skips one already waiting or running.
  dedupe: 'tail' | 'all';
}

interface Job { key: string; run: () => Promise<unknown> }

// Jobs run one at a time in the order added. A failed or timed-out job is reported and the next one goes on; a timed-out job is not stopped, only left behind.
export class SerialQueue {
  private readonly o: SerialQueueOptions;
  private readonly waiting: Job[] = [];
  private running: string | null = null;
  private loop: Promise<void> | null = null;

  constructor(options: SerialQueueOptions) { this.o = options; }

  add(key: string, run: () => Promise<unknown>): boolean {
    const duplicate = this.o.dedupe === 'all' ? this.running === key || this.waiting.some((j) => j.key === key) : this.waiting.at(-1)?.key === key;
    if (duplicate) return false;
    this.waiting.push({ key, run });
    this.loop ??= this.drain().finally(() => { this.loop = null; });
    return true;
  }

  remove(key: string): void {
    const at = this.waiting.findIndex((j) => j.key === key);
    if (at !== -1) this.waiting.splice(at, 1);
  }

  state(): { running: string | null; waiting: string[] } { return { running: this.running, waiting: this.waiting.map((j) => j.key) }; }

  idle(): Promise<void> { return this.loop ?? Promise.resolve(); }

  private async drain(): Promise<void> {
    for (let job = this.waiting.shift(); job; job = this.waiting.shift()) {
      this.running = job.key;
      try { await this.limited(job); } catch (e) { this.o.onError(job.key, e instanceof Error ? e : new Error(String(e))); } finally { this.running = null; }
    }
  }

  private limited(job: Job): Promise<unknown> {
    const work = job.run();
    if (!this.o.timeoutMs) return work;
    let timer: NodeJS.Timeout;
    work.catch(() => {});
    return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`took longer than ${this.o.timeoutMs} ms`)), this.o.timeoutMs); })]).finally(() => clearTimeout(timer));
  }
}
