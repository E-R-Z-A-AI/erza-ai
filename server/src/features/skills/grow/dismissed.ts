import path from 'node:path';
import type { Config } from '../../../shared/config.ts';
import { plainText, Rejections, type Hold } from '../../../shared/rejections.ts';
import type { Store } from '../../../shared/store.ts';

const FILE = 'skill-grow-dismissed.json';
const REJECTED = 'skill-grow-rejected.json';

// A dismissed session stays quiet; the same request in another session waits until it has come up again often enough.
export class SkillGrowDismissed {
  private readonly store: Store;
  private readonly max: number;
  private readonly requests: Rejections;
  constructor(store: Store, config: Config) {
    this.store = store;
    this.max = config.skillGrowDismissedMax;
    this.requests = new Rejections(path.join(store.dir, REJECTED), { max: config.skillGrowDismissedMax, days: config.skillGrowRejectedDays, againAfter: config.skillGrowRejectedAgainAfter });
  }

  has(sessionId: string): boolean { return this.list().includes(sessionId); }

  add(sessionId: string, request: string): void {
    if (!this.has(sessionId)) this.store.writeJson(FILE, [...this.list(), sessionId].slice(-this.max));
    if (plainText(request)) this.requests.reject('skill', plainText(request), sessionId);
  }

  hold(sessionId: string, request: string): Hold {
    if (this.has(sessionId)) return { offer: false };
    return plainText(request) ? this.requests.check('skill', plainText(request), sessionId) : { offer: true };
  }

  private list(): string[] {
    try {
      const raw = this.store.readJson<unknown>(FILE, []);
      return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [];
    } catch { return []; }
  }
}
