import type { MemoryEntry, MemoryKind } from '../../../../contracts/api.ts';
import { norm } from './cues.ts';

const words = (t: string) => new Set(norm(t).split(/\s+/).filter((w) => w.length > 2));

export interface Update { entry: MemoryEntry; overlap: number }

export function overlap(a: string, b: string): number {
  const mine = words(a);
  const theirs = words(b);
  const shared = [...mine].filter((w) => theirs.has(w)).length;
  return shared / (mine.size + theirs.size - shared || 1);
}

export function likelyUpdate(c: { text: string; kind: MemoryKind; projectId: string | null }, current: MemoryEntry[], minOverlap: number): Update | undefined {
  let best: Update | undefined;
  for (const entry of current) {
    if (entry.kind !== c.kind || entry.projectId !== c.projectId) continue;
    const share = overlap(c.text, entry.text);
    if (share >= minOverlap && (!best || share > best.overlap)) best = { entry, overlap: share };
  }
  return best;
}
