import type { ModelCategory, ModelHealth, ModelUsage } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { isRecord, type Store } from '../../shared/store.ts';

const USAGE = 'models-usage.json';
type Counts = Omit<ModelUsage, 'limit'>;
interface Usage { day: string; counts: Partial<Record<ModelCategory, Counts>> }
// provider: the registry provider's id, empty for an address typed on the category or in the environment.
export interface Call { category: ModelCategory; adapter: string; host: string; bytes: number; provider: string }
interface Pending { call: Call; outcome: string; calls: number; bytes: number; ms: number }

const localDay = () => new Date().toLocaleDateString('en-CA');

// Every provider call passes here: the daily cap, the concurrency cap, the counts, and the Activity log, which gets
// one row per category, host and outcome per window instead of one per call.
export class Meter {
  private readonly config: Config;
  private readonly store: Store;
  private readonly audit: Audit;
  private usage: Usage;
  private readonly active = new Map<ModelCategory, number>();
  private readonly waiting = new Map<ModelCategory, (() => void)[]>();
  private readonly healthOf = new Map<ModelCategory, ModelHealth>();
  private readonly pending = new Map<string, Pending>();
  private timer: NodeJS.Timeout | null = null;

  constructor(config: Config, store: Store, audit: Audit) {
    this.config = config;
    this.store = store;
    this.audit = audit;
    const saved = store.readJsonOrAside<Usage | null>(USAGE, null, (v) => v === null || isRecord(v));
    this.usage = saved && typeof saved.day === 'string' && saved.counts && typeof saved.counts === 'object' ? saved : { day: localDay(), counts: {} };
  }

  async run<T>(call: Call, work: () => Promise<T>): Promise<T> {
    if (this.counts(call.category).calls >= this.config.modelCallsPerDay) {
      this.note(call, 'refused: daily limit', 0);
      throw new Error(`The daily limit of ${this.config.modelCallsPerDay} ${call.category} calls is reached; it resets at midnight.`);
    }
    await this.slot(call.category);
    const started = Date.now();
    let failed = false;
    try {
      const result = await work();
      this.healthOf.set(call.category, { state: 'ok', at: new Date().toISOString(), detail: `The last call to ${call.host} succeeded.` });
      return result;
    } catch (error) {
      failed = true;
      this.healthOf.set(call.category, { state: 'failed', at: new Date().toISOString(), detail: (error as Error).message });
      throw error;
    } finally {
      this.release(call.category);
      const counts = this.counts(call.category);
      this.usage.counts[call.category] = { calls: counts.calls + 1, failures: counts.failures + (failed ? 1 : 0), bytesSent: counts.bytesSent + call.bytes };
      // A failed write keeps the counts in memory; the cap still holds until restart.
      try { this.store.writeJson(USAGE, this.usage); } catch { }
      this.note(call, failed ? 'failed' : 'ok', Date.now() - started);
    }
  }

  usageOf(category: ModelCategory): ModelUsage {
    return { ...this.counts(category), limit: this.config.modelCallsPerDay };
  }

  health(category: ModelCategory): ModelHealth {
    return this.healthOf.get(category) ?? { state: 'not-tested', at: null, detail: 'No call since ERZA started.' };
  }

  setHealth(category: ModelCategory, health: ModelHealth): void { this.healthOf.set(category, health); }

  clearHealth(category: ModelCategory): void { this.healthOf.delete(category); }

  private counts(category: ModelCategory): Counts {
    if (this.usage.day !== localDay()) this.usage = { day: localDay(), counts: {} };
    return this.usage.counts[category] ?? { calls: 0, failures: 0, bytesSent: 0 };
  }

  private async slot(category: ModelCategory): Promise<void> {
    while ((this.active.get(category) ?? 0) >= this.config.modelMaxConcurrent) {
      await new Promise<void>((resolve) => this.waiting.set(category, [...(this.waiting.get(category) ?? []), resolve]));
    }
    this.active.set(category, (this.active.get(category) ?? 0) + 1);
  }

  private release(category: ModelCategory): void {
    this.active.set(category, (this.active.get(category) ?? 1) - 1);
    this.waiting.get(category)?.shift()?.();
  }

  private note(call: Call, outcome: string, ms: number): void {
    const key = [call.category, call.provider, call.adapter, call.host, outcome].join('|');
    const row = this.pending.get(key) ?? { call, outcome, calls: 0, bytes: 0, ms: 0 };
    this.pending.set(key, { ...row, calls: row.calls + 1, bytes: row.bytes + call.bytes, ms: row.ms + ms });
    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), this.config.modelActivityWindowMs);
      this.timer.unref();
    }
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const { call, outcome, calls, bytes, ms } of this.pending.values()) {
      this.audit({
        actor: 'app', area: 'models', action: `${call.category} calls`, outcome,
        detail: `${call.adapter} at ${call.host}: ${calls} call${calls === 1 ? '' : 's'}, ${bytes} bytes sent, ${ms} ms in total${call.provider ? `; provider ${call.provider}` : ''}`,
      });
    }
    this.pending.clear();
  }
}
