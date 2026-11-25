import type { KnowledgeEdgeKind, KnowledgePathResponse } from '../../../../../../contracts/api.ts';
import type { ShapeModel } from './model.ts';

const ORDER: Record<KnowledgeEdgeKind, number> = { imports: 0, link: 1, meaning: 2, entity: 3 };

// The fewest steps between two files over the kinds of link asked for, either way along each link. Among equally short ways
// the stronger links win (uses before mentions before similarity before shared names), then file order, so it never varies.
export function shortestPath(model: ShapeModel, from: string, to: string, kinds: ReadonlySet<KnowledgeEdgeKind>): KnowledgePathResponse {
  const a = model.index.get(from);
  const b = model.index.get(to);
  const none = { from, to, found: false, steps: [] };
  if (a === undefined || b === undefined) return none;
  if (a === b) return { from, to, found: true, steps: [] };
  const near: { j: number; e: number }[][] = Array.from({ length: model.files.length }, () => []);
  model.edges.forEach((e, k) => { if (kinds.has(e.kind)) { near[e.a].push({ j: e.b, e: k }); near[e.b].push({ j: e.a, e: k }); } });
  const rank = (x: { j: number; e: number }, y: { j: number; e: number }) =>
    ORDER[model.edges[x.e].kind] - ORDER[model.edges[y.e].kind] || model.edges[y.e].weight - model.edges[x.e].weight || x.j - y.j;
  for (const list of near) list.sort(rank);
  const via = new Int32Array(model.files.length).fill(-1);
  const came = new Int32Array(model.files.length).fill(-1);
  via[a] = -2;
  const queue = [a];
  for (let head = 0; head < queue.length && via[b] === -1; head++) {
    const v = queue[head];
    for (const { j, e } of near[v]) if (via[j] === -1) { via[j] = e; came[j] = v; queue.push(j); }
  }
  if (via[b] === -1) return none;
  const steps = [];
  for (let v = b; v !== a; v = came[v]) {
    const e = model.edges[via[v]];
    steps.push({ path: model.files[v].path, kind: e.kind, forward: e.a === came[v] });
  }
  return { from, to, found: true, steps: steps.reverse() };
}
