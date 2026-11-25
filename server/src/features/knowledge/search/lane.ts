// The embedder and the OCR model share one machine: one piece of work at a time, a question before the backlog.
export const LANE = { question: 0, embed: 1, media: 2 } as const;
export type LaneRank = (typeof LANE)[keyof typeof LANE];

interface Waiting { rank: LaneRank; start: () => Promise<void>; dropped: boolean }

export class ModelLane {
  private readonly waiting: Waiting[] = [];
  private busy = false;

  // A signal that fires while the work still waits drops it unrun; once started, the work watches the signal itself.
  run<T>(rank: LaneRank, work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const item: Waiting = { rank, dropped: false, start: () => work().then(resolve, reject) };
      signal?.addEventListener('abort', () => { if (this.waiting.includes(item)) { item.dropped = true; reject(signal.reason as Error); } }, { once: true });
      const at = this.waiting.findIndex((w) => w.rank > rank);
      this.waiting.splice(at === -1 ? this.waiting.length : at, 0, item);
      void this.next();
    });
  }

  private async next(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (let item = this.waiting.shift(); item; item = this.waiting.shift()) if (!item.dropped) await item.start();
    } finally { this.busy = false; }
  }
}
