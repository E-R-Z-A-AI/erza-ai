import type { KnowledgeEdgeKind, KnowledgeMapLevel, KnowledgeMapLink } from '../../../../../contracts/api.ts';
import { folderOf, LINK } from './look.ts';

export interface Pair { a: string; b: string; count: number; links: KnowledgeMapLink[] }

// Every kind between two things added up, strongest pair first, ties by name so the order never changes.
export function pairsOf(links: KnowledgeMapLink[], kinds: ReadonlySet<KnowledgeEdgeKind>): Pair[] {
  const pairs = new Map<string, Pair>();
  for (const l of links) {
    if (!kinds.has(l.kind)) continue;
    const [a, b] = l.from < l.to ? [l.from, l.to] : [l.to, l.from];
    const pair = pairs.get(`${a}\0${b}`) ?? { a, b, count: 0, links: [] };
    pair.count += l.count;
    pair.links.push(l);
    pairs.set(`${a}\0${b}`, pair);
  }
  return [...pairs.values()].sort((x, y) => y.count - x.count || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
}

// Where a file sits in a level: itself when shown, else its folder's "own files" part, else the deepest part holding it.
export function memberOf(level: KnowledgeMapLevel, path: string): string | null {
  if (level.files.some((f) => f.path === path)) return path;
  const folder = folderOf(path);
  const own = level.parts.find((p) => p.own && p.path === folder);
  if (own) return own.key;
  let best: KnowledgeMapLevel['parts'][number] | null = null;
  for (const p of level.parts) {
    if (!p.own && (folder === p.path || folder.startsWith(`${p.path}/`)) && (!best || p.path.length > best.path.length)) best = p;
  }
  return best?.key ?? null;
}

// How one link reads from one end: "uses", "is used by", "similar in meaning".
export const wordFrom = (link: KnowledgeMapLink, end: string) => (link.from === end ? LINK[link.kind].out : LINK[link.kind].in).toLowerCase();
export const otherEnd = (link: { from: string; to: string }, end: string) => (link.from === end ? link.to : link.from);
