import type { AccountState, ProviderAdapter } from '../sessions/index.ts';

interface Held { at: number; value: AccountState | null }

// Reading an account starts the runtime for a second or several, so the answer is kept a while and read in the
// background: the picker shows the last answer and never waits for a fresh one.
export class AccountCache {
  private readonly adapters: () => ProviderAdapter[];
  private readonly ttlMs: number;
  private readonly held = new Map<string, Held>();
  private readonly reading = new Map<string, Promise<void>>();

  constructor(adapters: () => ProviderAdapter[], ttlMs: number) {
    this.adapters = adapters;
    this.ttlMs = ttlMs;
  }

  // null: not read yet, or this runtime cannot say.
  get(runtime: string): AccountState | null {
    const h = this.held.get(runtime);
    if (!h || Date.now() - h.at > this.ttlMs) void this.refresh(runtime);
    return h?.value ?? null;
  }

  refresh(runtime: string): Promise<void> {
    const adapter = this.adapters().find((a) => a.descriptor.id === runtime);
    if (!adapter?.account) return Promise.resolve();
    const running = this.reading.get(runtime);
    if (running) return running;
    // An adapter that throws before its promise (a missing program) must not take down every agent's state.
    const read = Promise.resolve().then(() => adapter.account!())
      .catch((e: Error): AccountState => ({ signedIn: null, limited: false, until: null, detail: `The account could not be read (${e.message}).` }))
      .then((value) => { this.held.set(runtime, { at: Date.now(), value }); })
      .finally(() => this.reading.delete(runtime));
    this.reading.set(runtime, read);
    return read;
  }

  // Waits for reads that are not held yet, at most waitMs, so a first page load can show real states.
  async warm(runtimes: string[], waitMs: number): Promise<void> {
    const missing = runtimes.filter((r) => !this.held.has(r));
    if (!missing.length) return;
    await Promise.race([Promise.all(missing.map((r) => this.refresh(r))), new Promise((resolve) => setTimeout(resolve, waitMs))]);
  }
}
