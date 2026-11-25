export interface FailLockSettings { limit: number; windowMs: number; lockoutMs: number; maxKeys: number }

interface Entry { fails: number[]; until: number }

// Bad proofs per source: past the limit inside the window the source's bad proofs answer 429 until the lockout ends; a good proof still passes.
export class FailLock {
  private readonly entries = new Map<string, Entry>();
  private readonly s: FailLockSettings;

  constructor(s: FailLockSettings) { this.s = s; }

  // Milliseconds the key stays locked; 0 when it may try.
  locked(key: string, now: number): number {
    const e = this.entries.get(key);
    return e && e.until > now ? e.until - now : 0;
  }

  failed(key: string, now: number): void {
    const e = this.entries.get(key) ?? { fails: [], until: 0 };
    e.fails = [...e.fails.filter((t) => now - t < this.s.windowMs), now];
    if (e.fails.length >= this.s.limit) { e.until = now + this.s.lockoutMs; e.fails = []; }
    this.entries.delete(key);
    this.entries.set(key, e);
    while (this.entries.size > this.s.maxKeys) this.entries.delete(this.entries.keys().next().value as string);
  }
}
