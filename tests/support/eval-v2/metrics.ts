import type { Evidence } from './schema.ts';

export interface Found { path: string; page: number | null }
export interface Retrieval { any: boolean; complete: boolean; firstRank: number | null }

const norm = (f: string) => f.replace(/\\/g, '/').toLowerCase();
const covers = (e: Evidence, f: Found) => norm(e.file) === norm(f.path) && (e.page === undefined || f.page === e.page);

// Ranks are chunk positions; complete means every evidence item is covered within the first k results.
export function retrieval(evidence: Evidence[], found: Found[], k: number): Retrieval {
  const covered = evidence.map((e) => found.slice(0, k).some((f) => covers(e, f)));
  const at = found.findIndex((f) => evidence.some((e) => covers(e, f)));
  return { any: covered.some(Boolean), complete: evidence.length > 0 && covered.every(Boolean), firstRank: at < 0 ? null : at + 1 };
}

export const reciprocalRank = (rank: number | null, k: number) => (rank === null || rank > k ? 0 : 1 / rank);

const tokens = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

// Share of the question's distinct words that also appear in the evidence passage.
export function tokenOverlap(question: string, passage: string): number {
  const q = tokens(question);
  if (!q.size) return 0;
  const p = tokens(passage);
  return [...q].filter((t) => p.has(t)).length / q.size;
}
