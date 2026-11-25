import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../store.ts';

export interface DayCounts {
  day: string;
  release: number;
  conversations: number;
  messages: number;
  answered: number;
  notFound: number;
  guardRefused: Record<string, number>;
  limited: number;
  failed: number;
  latencyMs: number[];
  tokens: Record<string, { input: number; output: number }>;
  thumbs: { up: number; down: number };
  channels: Record<string, number>;
  handoffs: { asked: number; taken: number; back: number; timeout: number; unavailable: number };
  evals?: { cases: number; passed: number; ranAt: string };
}

const LATENCY_KEPT = 1_000;
const empty = (day: string, release: number): DayCounts => ({ day, release, conversations: 0, messages: 0, answered: 0, notFound: 0, guardRefused: {}, limited: 0, failed: 0, latencyMs: [], tokens: {}, thumbs: { up: 0, down: 0 }, channels: {}, handoffs: { asked: 0, taken: 0, back: 0, timeout: 0, unavailable: 0 } });
const percentile = (xs: number[], p: number): number | null => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };

// Counts only: no text, no conversation id, no address ever enters this file.
export class Usage {
  private readonly dir: string;
  private readonly release: number;
  private readonly now: () => Date;
  private counts: DayCounts;

  constructor(stateDir: string, release: number, now: () => Date = () => new Date()) {
    this.dir = path.join(stateDir, 'usage');
    fs.mkdirSync(this.dir, { recursive: true });
    this.release = release;
    this.now = now;
    this.counts = this.load();
  }

  private today(): string { return this.now().toISOString().slice(0, 10); }

  private load(): DayCounts {
    const day = this.today();
    try { return { ...empty(day, this.release), ...(JSON.parse(fs.readFileSync(path.join(this.dir, `${day}.json`), 'utf8')) as DayCounts), release: this.release }; } catch { return empty(day, this.release); }
  }

  current(): DayCounts {
    if (this.counts.day !== this.today()) this.counts = this.load();
    return this.counts;
  }

  tokensToday(): number { return Object.values(this.current().tokens).reduce((n, t) => n + t.input + t.output, 0); }

  change(fn: (c: DayCounts) => void): void {
    const c = this.current();
    fn(c);
    if (c.latencyMs.length > LATENCY_KEPT) c.latencyMs.splice(0, c.latencyMs.length - LATENCY_KEPT);
    const file = path.join(this.dir, `${c.day}.json`);
    replaceFile(file, JSON.stringify(c));
  }

  summary(): Record<string, unknown> {
    const { latencyMs, ...rest } = this.current();
    return { ...rest, latencyP50Ms: percentile(latencyMs, 0.5), latencyP95Ms: percentile(latencyMs, 0.95) };
  }
}
