import type { Ranked } from './rank.ts';
import type { PassageRow } from './store.ts';

// byMeaning: only the meaning list found this file; it shows its closest passage, partial unless its similarity reaches confident.
export interface Fused extends Ranked { byMeaning: boolean }

export const weak = (hit: Fused): boolean => hit.byMeaning && hit.partial;

// Reciprocal Rank Fusion over files: each list adds weight / (k + the file's rank in it); nearest is closest first.
// A file found by meaning alone with a low similarity never sits above the others, however its fused score compares.
// Word hits are not put in tiers by partial: of a long question every one is partial, and they would all sink under meaning.
// judged: whether a file has a vector at all. One that has none cannot be in the meaning list, so its place there is
// taken to match its place by words; left at nothing, every file that has a vector would pass it.
export function fuse(lexical: Ranked[], nearest: { row: PassageRow; similarity: number }[], k: number, weight: number, confident: number, judged: (path: string) => boolean = () => true): { fused: Fused[]; meaningOnly: number } {
  const files = new Map<string, { score: number; hits: Fused[] }>();
  for (const hit of lexical) {
    let file = files.get(hit.row.path);
    if (!file) { file = { score: (judged(hit.row.path) ? 1 : 1 + weight) / (k + files.size + 1), hits: [] }; files.set(hit.row.path, file); }
    file.hits.push({ ...hit, byMeaning: false });
  }
  const seen = new Set<string>();
  let meaningOnly = 0;
  for (const { row, similarity } of nearest) {
    if (seen.has(row.path)) continue;
    seen.add(row.path);
    const score = weight / (k + seen.size);
    const file = files.get(row.path);
    if (file) file.score += score;
    else { files.set(row.path, { score, hits: [{ row, score: 0, partial: similarity < confident, byMeaning: true }] }); meaningOnly++; }
  }
  const fused = [...files.values()].sort((a, b) => Number(weak(a.hits[0])) - Number(weak(b.hits[0])) || b.score - a.score).flatMap((f) => f.hits.map((h) => ({ ...h, score: Number(f.score.toFixed(6)) })));
  return { fused, meaningOnly };
}
