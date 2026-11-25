import type { KnowledgeEdgeKind, KnowledgeMapEdge } from '../../../../../contracts/api.ts';
import { LINK } from './look.ts';

export type Relation = 'usedBy' | 'mentionedBy' | 'uses' | 'mentions' | 'similar' | 'sameName';
export interface Neighbour { path: string; relation: Relation; kind: KnowledgeEdgeKind; weight: number; via: string[] }
export interface Group { relation: Relation; label: string; items: Neighbour[] }
export interface Shown { relation: Relation; label: string; items: Neighbour[]; more: number }

export const RELATIONS: Relation[] = ['usedBy', 'mentionedBy', 'uses', 'mentions', 'similar', 'sameName'];
const KIND: Record<Relation, KnowledgeEdgeKind> = { usedBy: 'imports', uses: 'imports', mentionedBy: 'link', mentions: 'link', similar: 'meaning', sameName: 'entity' };
export const RELATION_LABEL: Record<Relation, string> = {
  usedBy: LINK.imports.in, uses: LINK.imports.out, mentionedBy: LINK.link.in, mentions: LINK.link.out, similar: LINK.meaning.label, sameName: LINK.entity.out,
};

export function relationOf(e: KnowledgeMapEdge, file: string): Relation {
  const outward = e.from === file;
  if (e.kind === 'imports') return outward ? 'uses' : 'usedBy';
  if (e.kind === 'link') return outward ? 'mentions' : 'mentionedBy';
  return e.kind === 'meaning' ? 'similar' : 'sameName';
}

export function groups(edges: (KnowledgeMapEdge & { path: string })[], file: string, kinds: ReadonlySet<KnowledgeEdgeKind>): Group[] {
  const by = new Map<Relation, Neighbour[]>();
  for (const e of edges) {
    if (!kinds.has(e.kind)) continue;
    const relation = relationOf(e, file);
    by.set(relation, [...(by.get(relation) ?? []), { path: e.path, relation, kind: KIND[relation], weight: e.weight, via: e.via }]);
  }
  return RELATIONS.filter((r) => by.has(r)).map((relation) => ({
    relation, label: RELATION_LABEL[relation],
    items: by.get(relation)!.sort((a, b) => b.weight - a.weight || a.path.localeCompare(b.path)),
  }));
}

// Each group keeps its heading and at least one row where it can; a group cut short ends on a "N more" row.
export function allot(sizes: number[], rows: number): { shown: number; more: number }[] {
  let budget = rows - sizes.length;
  const shown = sizes.map(() => 0);
  for (let grew = true; budget > 0 && grew;) {
    grew = false;
    for (let i = 0; i < sizes.length && budget > 0; i++) if (shown[i] < sizes[i]) { shown[i]++; budget--; grew = true; }
  }
  return sizes.map((n, i) => {
    if (shown[i] >= n) return { shown: n, more: 0 };
    const s = Math.max(shown[i] - 1, 0);
    return { shown: s, more: n - s };
  });
}

const rowsOf = (gs: Group[]) => gs.reduce((sum, g) => sum + 1 + g.items.length, 0);

// What points at the file on the start side, what it points at on the end side; meaning and shared names go where there is less.
export function sides(all: Group[], rows: number): { start: Shown[]; end: Shown[] } {
  const start = all.filter((g) => g.relation === 'usedBy' || g.relation === 'mentionedBy');
  const end = all.filter((g) => g.relation === 'uses' || g.relation === 'mentions');
  for (const g of all.filter((x) => x.relation === 'similar' || x.relation === 'sameName')) (rowsOf(start) <= rowsOf(end) ? start : end).push(g);
  const fit = (gs: Group[]): Shown[] => {
    const plan = allot(gs.map((g) => g.items.length), rows);
    return gs.map((g, i) => ({ relation: g.relation, label: g.label, items: g.items.slice(0, plan[i].shown), more: plan[i].more }));
  };
  return { start: fit(start), end: fit(end) };
}
