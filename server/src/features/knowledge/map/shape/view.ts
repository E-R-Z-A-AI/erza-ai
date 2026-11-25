import type { KnowledgeEdgeKind, KnowledgeGraphEdge, KnowledgeGraphNode, KnowledgeGraphResponse, KnowledgeGraphTube } from '../../../../../../contracts/api.ts';
import { hashOf, type ShapeModel } from './model.ts';
import type { Sphere } from './placement.ts';

export interface ShapeCaps { nodes: number; edges: number; open: number }
export type ShapeView = Omit<KnowledgeGraphResponse, 'semantic' | 'totalByKind'>;

const ORDER: Record<KnowledgeEdgeKind, number> = { imports: 0, link: 1, meaning: 2, entity: 3 };
const round = (v: number) => Math.round(v * 100) / 100;

export const METHOD = {
  communities: 'Groups are found from the links alone, not from folders: Louvain modularity over every link, weighted by kind and strength, in a fixed order with no randomness, then any group whose files do not reach each other is split. A group is named by the folder most of its files share, or else by its hub file and the words that set it apart.',
  hubs: 'Hubs are the files the most other files use or mention.',
  bridges: 'Bridges lie most often on the shortest way between two other files (betweenness, over every kind of link).',
  layout: 'Each file starts where its part sits in the Parts view, at a depth set by its group, and is held near there while links pull it toward the files it connects to, for a fixed number of steps. The same index gives the same space.',
};

// placed: each placed file's position. Groups whose files are all placed are open in space; the others show as spheres only.
export function view(model: ShapeModel, placed: Map<number, [number, number, number]>, spheres: Sphere[], caps: ShapeCaps): ShapeView {
  const n = model.files.length;
  const hubOf = new Map(model.hubs.map((i, r) => [i, r + 1]));
  const bridgeOf = new Map(model.bridges.map((i, r) => [i, r + 1]));
  const at = new Int32Array(n).fill(-1);
  const nodes: KnowledgeGraphNode[] = [];
  for (let i = 0; i < n; i++) {
    const p = placed.get(i);
    if (!p) continue;
    const f = model.files[i];
    at[i] = nodes.length;
    nodes.push({
      id: f.path, type: f.type, bytes: f.bytes, degree: model.degree[i], usedBy: model.usedBy[i], hub: hubOf.get(i) ?? 0, bridge: bridgeOf.get(i) ?? 0,
      community: model.groups[model.group[i]].id, part: model.part[i], x: round(p[0]), y: round(p[1]), z: round(p[2]),
    });
  }
  const shown = model.edges.filter((e) => at[e.a] >= 0 && at[e.b] >= 0);
  const edges: KnowledgeGraphEdge[] = shown
    .sort((x, y) => ORDER[x.kind] - ORDER[y.kind] || y.weight - x.weight || x.a - y.a || x.b - y.b)
    .slice(0, caps.edges)
    .map((e) => ({ a: at[e.a], b: at[e.b], kind: e.kind, weight: e.weight }))
    .sort((x, y) => x.a - y.a || x.b - y.b || ORDER[x.kind] - ORDER[y.kind]);
  const tubes = new Map<number, KnowledgeGraphTube>();
  const groups = model.groups.length;
  for (const e of model.edges) {
    const [a, b] = [model.group[e.a], model.group[e.b]].sort((x, y) => x - y);
    if (a === b) continue;
    const tube = tubes.get(a * groups + b) ?? { a, b, counts: {} };
    tube.counts[e.kind] = (tube.counts[e.kind] ?? 0) + 1;
    tubes.set(a * groups + b, tube);
  }
  const communities = model.groups.map((g, k) => ({
    id: g.id, name: g.name, files: g.members.length, spans: g.spans, folders: g.folders, terms: g.terms,
    hubs: g.members.filter((i) => hubOf.has(i)).map((i) => model.files[i].path), bridges: g.members.filter((i) => bridgeOf.has(i)).map((i) => model.files[i].path),
    loose: g.loose, placed: g.members.every((i) => placed.has(i)),
    x: round(spheres[k].x), y: round(spheres[k].y), z: round(spheres[k].z), radius: round(spheres[k].radius),
  }));
  const tubeList = [...tubes.entries()].sort((p, q) => p[0] - q[0]).map(([, t]) => t);
  const version = hashOf(JSON.stringify([nodes, edges, communities.map((c) => [c.id, c.name, c.placed, c.x, c.y, c.z]), tubeList]));
  return {
    version, capped: n > caps.nodes, nodes, edges, communities, tubes: tubeList, parts: model.parts,
    hubs: model.hubs.map((i) => model.files[i].path), bridges: model.bridges.map((i) => model.files[i].path), method: METHOD,
    totalFiles: n, totalEdges: model.edges.length, hiddenEdges: shown.length - edges.length,
  };
}
