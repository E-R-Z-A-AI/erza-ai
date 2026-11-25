import type { KnowledgeMapLevel, KnowledgeMapPart } from '../../../../../contracts/api.ts';
import type { Pair } from './links.ts';

export const SMALL = '\0small';

// Parts under a share of the level fold into one cell, so no cell is too small for its name; one small part stays as it is.
export function foldSmall(level: KnowledgeMapLevel, share: number): { level: KnowledgeMapLevel; small: KnowledgeMapPart[] } {
  const total = level.totalFiles || 1;
  const small = level.parts.filter((p) => p.files / total < share);
  if (small.length < 2) return { level, small: [] };
  const types: Record<string, number> = {};
  for (const p of small) for (const [t, n] of Object.entries(p.types)) types[t] = (types[t] ?? 0) + n;
  const folded: KnowledgeMapPart = {
    key: SMALL, path: '.', own: true, types, files: small.reduce((s, p) => s + p.files, 0), bytes: small.reduce((s, p) => s + p.bytes, 0),
    folders: small.reduce((s, p) => s + p.folders, 0), inner: small.reduce((s, p) => s + p.inner, 0),
  };
  return { level: { ...level, parts: [...level.parts.filter((p) => !small.includes(p)), folded] }, small };
}

// What one thing connects to, counted per other thing; parts folded away count under their folded cell.
export function connectionsOf(pairs: Pair[], key: string, folded: ReadonlySet<string>): Map<string, number> {
  const as = (k: string) => (folded.has(k) ? SMALL : k);
  const counts = new Map<string, number>();
  for (const p of pairs) {
    const [a, b] = [as(p.a), as(p.b)];
    if (a === b) continue;
    const other = a === key ? b : b === key ? a : null;
    if (other) counts.set(other, (counts.get(other) ?? 0) + p.count);
  }
  return counts;
}
