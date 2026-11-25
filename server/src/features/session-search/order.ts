import { DAY_MS } from '../../shared/time.ts';

// rank: FTS5's bm25, lower is better. complete: holds every word and phrase searched for.
export interface Candidate { rank: number; at: string; complete: boolean }

// Messages holding everything searched for come first. Within each group the best match leads, and a match loses half
// its weight for every halfLifeDays of age, so of two equally good matches the newer wins. halfLifeDays 0: no ageing.
export function weight(c: Candidate, now: number, halfLifeDays: number): number {
  const relevance = Math.max(-c.rank, 0) + 1;
  if (!halfLifeDays) return relevance;
  const age = Math.max(0, now - Date.parse(c.at)) / DAY_MS;
  return relevance * 0.5 ** (age / halfLifeDays);
}

export function order<T extends Candidate>(found: T[], now: number, halfLifeDays: number): T[] {
  const scored = found.map((c) => ({ c, w: weight(c, now, halfLifeDays) }));
  scored.sort((a, b) => Number(b.c.complete) - Number(a.c.complete) || b.w - a.w || b.c.at.localeCompare(a.c.at));
  return scored.map((s) => s.c);
}
