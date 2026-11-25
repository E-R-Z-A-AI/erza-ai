import type { KnowledgeEdgeKind, KnowledgeGraphPart, KnowledgeMapNode } from '../../../../../../contracts/api.ts';
import { type Graph, mapEdges } from '../graph.ts';
import { betweenness, usedBy } from './centrality.ts';
import { findGroups } from './groups.ts';
import type { WeightedEdge } from './louvain.ts';
import { nameGroups } from './naming.ts';

export type KindWeights = Record<KnowledgeEdgeKind, number>;
export interface ShapeTuning { hubs: number; bridges: number; bridgeSources: number; minGroup: number; resolution: number; weights: KindWeights }
export interface ShapeEdge { a: number; b: number; kind: KnowledgeEdgeKind; weight: number }
export interface ShapeGroup { id: string; name: string; terms: string[]; folders: string[]; members: number[]; loose: boolean; spans: string[] }
// Everything the shape needs about every file of the project; where files go in space is placed separately.
export interface ShapeModel {
  files: KnowledgeMapNode[]; index: Map<string, number>; edges: ShapeEdge[]; degree: Int32Array; usedBy: Int32Array; between: Float64Array;
  hubs: number[]; bridges: number[]; group: Int32Array; groups: ShapeGroup[]; part: string[]; parts: KnowledgeGraphPart[];
}

export const DIRECTED: Record<KnowledgeEdgeKind, boolean> = { imports: true, link: true, meaning: false, entity: false };
export const LOOSE_ID = 'loose';

export function hashOf(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

// 0..1 per link: a use or a mention is whole; similarity is the cosine; shared names saturate at the rarity of a name two files alone hold.
function strength(kind: KnowledgeEdgeKind, weight: number, files: number): number {
  if (kind === 'meaning') return Math.min(1, Math.max(0, weight));
  if (kind === 'entity') return Math.min(1, weight / Math.max(Math.log(files / 2), 1));
  return 1;
}

export function pairWeights(n: number, edges: ShapeEdge[], weights: KindWeights, keep: (i: number) => boolean = () => true): WeightedEdge[] {
  const pairs = new Map<number, number>();
  for (const e of edges) {
    if (!keep(e.a) || !keep(e.b)) continue;
    const [x, y] = e.a < e.b ? [e.a, e.b] : [e.b, e.a];
    pairs.set(x * n + y, (pairs.get(x * n + y) ?? 0) + weights[e.kind] * e.weight);
  }
  return [...pairs].filter(([, w]) => w > 0).sort((p, q) => p[0] - q[0]).map(([key, w]) => ({ a: Math.floor(key / n), b: key % n, w }));
}

export async function buildModel(graph: Graph, parts: { partOf: Map<string, string>; parts: KnowledgeGraphPart[] }, tuning: ShapeTuning, pause: () => Promise<void>): Promise<ShapeModel> {
  const files = [...graph.nodes.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const index = new Map(files.map((f, i) => [f.path, i]));
  const n = files.length;
  const edges: ShapeEdge[] = [];
  const vias: string[][] = [];
  const degree = new Int32Array(n);
  for (const e of mapEdges(graph)) {
    const a = index.get(e.from);
    const b = index.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    edges.push({ a, b, kind: e.kind, weight: Math.round(strength(e.kind, e.weight, n) * 1000) / 1000 });
    vias.push(e.via);
    degree[a]++;
    degree[b]++;
  }
  const weighted = pairWeights(n, edges, tuning.weights);
  await pause();
  const found = await findGroups(n, weighted, { resolution: tuning.resolution, minGroup: tuning.minGroup, pause });
  const used = usedBy(n, edges.map((e) => ({ a: e.a, b: e.b, directed: DIRECTED[e.kind] })));
  const near = Array.from({ length: n }, () => [] as number[]);
  for (const w of weighted) { near[w.a].push(w.b); near[w.b].push(w.a); }
  const between = await betweenness(near.map((l) => Int32Array.from(l)), tuning.bridgeSources, pause);
  const byUse = (x: number, y: number) => used[y] - used[x] || degree[y] - degree[x] || (files[x].path < files[y].path ? -1 : 1);
  const part = files.map((f) => parts.partOf.get(f.path) ?? f.folder);

  const group = new Int32Array(n).fill(found.lists.length);
  found.lists.forEach((list, g) => { for (const i of list) group[i] = g; list.sort(byUse); });
  const shared = found.lists.map(() => new Map<string, Set<number>>());
  edges.forEach((e, k) => {
    if (e.kind !== 'entity' || group[e.a] !== group[e.b] || group[e.a] === found.lists.length) return;
    for (const label of vias[k]) shared[group[e.a]].set(label, (shared[group[e.a]].get(label) ?? new Set<number>()).add(e.a).add(e.b));
  });
  const names = nameGroups({ members: found.lists.map((list) => list.map((i) => files[i].path)), entities: shared.map((m) => [...m].map(([label, held]) => ({ label, files: held.size }))) });
  const spread = (list: number[]) => {
    const counts = new Map<string, number>();
    for (const i of list) counts.set(part[i], (counts.get(part[i]) ?? 0) + 1);
    return { spans: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([key]) => key) };
  };
  const ids = new Set<string>();
  const groups: ShapeGroup[] = found.lists.map((list, g) => {
    let id = `c${hashOf(files[list[0]].path)}`;
    while (ids.has(id)) id += 'x';
    ids.add(id);
    return { id, ...names[g], members: list, loose: false, ...spread(list) };
  });
  if (found.loose.length) groups.push({ id: LOOSE_ID, name: 'Few or no connections', terms: [], folders: [], members: found.loose.sort(byUse), loose: true, ...spread(found.loose) });
  const all = [...Array(n).keys()];
  const hubs = all.filter((i) => used[i] > 0).sort(byUse).slice(0, tuning.hubs);
  const bridges = all.filter((i) => between[i] > 0).sort((x, y) => between[y] - between[x] || byUse(x, y)).slice(0, tuning.bridges);
  return { files, index, edges, degree, usedBy: used, between, hubs, bridges, group, groups, part, parts: parts.parts };
}
