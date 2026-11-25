import { describe, expect, it } from 'vitest';
import type { KnowledgeMapEdge, KnowledgeMapNode } from '../../contracts/api.ts';
import { withDegrees } from '../../server/src/features/knowledge/map/graph.ts';
import { betweenness, usedBy } from '../../server/src/features/knowledge/map/shape/centrality.ts';
import { splitPieces } from '../../server/src/features/knowledge/map/shape/groups.ts';
import { louvain, modularity, type WeightedEdge } from '../../server/src/features/knowledge/map/shape/louvain.ts';
import { buildModel, type ShapeTuning } from '../../server/src/features/knowledge/map/shape/model.ts';
import { dominantFolder, nameGroups, termsOf } from '../../server/src/features/knowledge/map/shape/naming.ts';
import { shortestPath } from '../../server/src/features/knowledge/map/shape/path.ts';
import { place, spheres } from '../../server/src/features/knowledge/map/shape/placement.ts';
import { view } from '../../server/src/features/knowledge/map/shape/view.ts';

const clique = (from: number, size: number): WeightedEdge[] => {
  const out: WeightedEdge[] = [];
  for (let a = from; a < from + size; a++) for (let b = a + 1; b < from + size; b++) out.push({ a, b, w: 1 });
  return out;
};
const pause = () => Promise.resolve();
const WEIGHTS = { imports: 1, link: 0.8, meaning: 0.6, entity: 0.4 };
const TUNING: ShapeTuning = { hubs: 3, bridges: 3, bridgeSources: 400, minGroup: 3, resolution: 1, weights: WEIGHTS };
const FORCES = { steps: 120, theta: 1, repulsion: 40, distance: 30, anchor: 0.02, group: 0.04, decay: 0.4 };
const node = (path: string): KnowledgeMapNode => ({ path, type: path.slice(path.lastIndexOf('.') + 1), bytes: 10, folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.', degree: 0 });

// Three tight groups of files (sessions, approvals, search), sessions/manager.ts used by the other two, plus one file alone.
const FILES = [
  'server/sessions/manager.ts', 'server/sessions/queue.ts', 'server/sessions/stream.ts', 'server/sessions/history.ts',
  'web/approvals/ApprovalCard.tsx', 'web/approvals/ApprovalList.tsx', 'web/approvals/approvalState.ts',
  'server/search/index.ts', 'server/search/rank.ts', 'server/search/store.ts', 'README.md',
];
function project(extra: string[] = []) {
  const files = [...FILES, ...extra];
  const edges: KnowledgeMapEdge[] = [];
  const link = (a: number, b: number, kind: KnowledgeMapEdge['kind'] = 'imports') => edges.push({ from: files[a], to: files[b], kind, weight: kind === 'meaning' ? 0.8 : 1, via: [] });
  for (const group of [[0, 1, 2, 3], [4, 5, 6], [7, 8, 9]]) for (const a of group) for (const b of group) if (a < b) link(b, a);
  link(4, 0);
  link(7, 0);
  link(8, 9, 'meaning');
  extra.forEach((_, k) => link(FILES.length + k, 5));
  return { files, graph: withDegrees(new Map(files.map((f) => [f, node(f)])), edges, 0) };
}
const partsOf = (files: string[]) => {
  const partOf = new Map(files.map((f) => [f, f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '.']));
  const counts = new Map<string, number>();
  for (const p of partOf.values()) counts.set(p, (counts.get(p) ?? 0) + 1);
  return { partOf, parts: [...counts].map(([key, files]) => ({ key, label: key, files })) };
};
const model = async (extra: string[] = []) => { const { files, graph } = project(extra); return buildModel(graph, partsOf(files), TUNING, pause); };
const all = (m: Awaited<ReturnType<typeof model>>) => [...m.files.keys()];

describe('groups found from the links', () => {
  it('separates cliques joined by one edge, with a high modularity, the same on every run', async () => {
    const edges = [...clique(0, 5), ...clique(5, 5), ...clique(10, 4), { a: 4, b: 5, w: 1 }, { a: 9, b: 10, w: 1 }];
    const first = await louvain(14, edges, { resolution: 1 });
    expect([...first]).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2]);
    expect(modularity(14, edges, first)).toBeGreaterThan(0.5);
    expect([...await louvain(14, edges, { resolution: 1, pause, every: 3 })]).toEqual([...first]);
  });

  it('merges a ring of small cliques into fewer groups at a lower resolution', async () => {
    const edges: WeightedEdge[] = [];
    for (let c = 0; c < 12; c++) { edges.push(...clique(c * 4, 4)); edges.push({ a: c * 4 + 3, b: ((c + 1) % 12) * 4, w: 1 }); }
    expect(new Set(await louvain(48, edges, { resolution: 1 })).size).toBeGreaterThan(new Set(await louvain(48, edges, { resolution: 0.2 })).size);
  });

  it('splits a community whose files do not reach each other, and sets tiny pieces and lone files aside', () => {
    const edges = [...clique(0, 3), ...clique(3, 3), { a: 6, b: 7, w: 1 }];
    const found = splitPieces(9, edges, Int32Array.from([0, 0, 0, 0, 0, 0, 1, 1, 2]), 3);
    expect(found.lists).toEqual([[0, 1, 2], [3, 4, 5]]);
    expect(found.loose).toEqual([6, 7, 8]);
  });
});

describe('hubs and bridges', () => {
  it('counts each file using another once, and only for uses and mentions', () => {
    expect([...usedBy(3, [{ a: 1, b: 0, directed: true }, { a: 1, b: 0, directed: true }, { a: 2, b: 0, directed: true }, { a: 0, b: 1, directed: false }])]).toEqual([2, 0, 0]);
  });

  it('gives betweenness to the file in the middle of a chain, exactly when every file is a source, and alike when sampled', async () => {
    const chain = [[1], [0, 2], [1, 3], [2, 4], [3]].map((l) => Int32Array.from(l));
    expect([...await betweenness(chain, 100, pause)]).toEqual([0, 3, 4, 3, 0]);
    const sampled = await betweenness(chain, 2, pause);
    expect(sampled[2]).toBeGreaterThan(sampled[0]);
  });
});

describe('group names', () => {
  it('splits paths into words, folders first, without extensions, numbers or short words', () => {
    expect(termsOf('web/src/features/sessions/ApprovalCard.tsx')).toEqual({ folder: ['web', 'src', 'features', 'sessions'], file: ['approval', 'card'] });
    expect(termsOf('docs/v2/2026-plan_notes.md')).toEqual({ folder: ['docs'], file: ['plan', 'notes'] });
  });

  it('finds the deepest folder holding most of the files, or none', () => {
    expect(dominantFolder(['a/b/c/x.ts', 'a/b/c/y.ts', 'a/b/z.ts'])).toBe('a/b/c');
    expect(dominantFolder(['a/x.ts', 'b/y.ts', 'c/z.ts'])).toBeNull();
  });

  it('names a group by its dominant folder, else by its hub and its own words, and never twice the same', () => {
    const names = nameGroups({
      members: [['server/sessions/manager.ts', 'server/sessions/queue.ts', 'server/sessions/approvals.ts'], ['web/sessions/List.tsx', 'web/sessions/Row.tsx', 'web/sessions/rowState.ts'], ['notes/budget.md', 'plans/budget-2026.md', 'mail/lena.md']],
      entities: [[], [], [{ label: 'Lena Haddad', files: 2 }]],
    });
    expect(names[0].name).toBe('server/sessions');
    expect(names[1].name).toBe('web/sessions');
    expect(names[2].name).toMatch(/^budget\.md · /);
    expect(names[2].terms).toContain('Lena Haddad');
  });
});

describe('the shape of a project', () => {
  it('finds the three groups, names them by folder, ranks hubs by use and bridges by betweenness', async () => {
    const m = await model();
    const named = m.groups.filter((g) => !g.loose);
    expect(named.map((g) => g.name)).toEqual(['sessions', 'search', 'approvals']);
    expect(named.map((g) => g.spans)).toEqual([['server/sessions'], ['server/search'], ['web/approvals']]);
    expect(m.groups.at(-1)!.loose).toBe(true);
    expect(m.groups.at(-1)!.members.map((i) => m.files[i].path)).toEqual(['README.md']);
    expect(m.files[m.hubs[0]].path).toBe('server/sessions/manager.ts');
    expect(m.files[m.bridges[0]].path).toBe('server/sessions/manager.ts');
    expect((await model()).groups.map((g) => [g.id, g.name])).toEqual(m.groups.map((g) => [g.id, g.name]));
  });

  it('places every file the same way to the byte on every run', async () => {
    const m = await model();
    const a = await place(m, all(m), { forces: FORCES, weights: WEIGHTS }, pause);
    const b = await place(await model(), all(m), { forces: FORCES, weights: WEIGHTS }, pause);
    expect(Buffer.from(b.buffer)).toEqual(Buffer.from(a.buffer));
    expect(a.every(Number.isFinite)).toBe(true);
  });

  it('moves the other files only a little when one file is added', async () => {
    const before = await model();
    const after = await model(['web/approvals/ApprovalBadge.tsx']);
    const p = await place(before, all(before), { forces: FORCES, weights: WEIGHTS }, pause);
    const q = await place(after, all(after), { forces: FORCES, weights: WEIGHTS }, pause);
    let extent = 0;
    let moved = 0;
    for (let i = 0; i < before.files.length; i++) {
      const j = after.index.get(before.files[i].path)!;
      moved = Math.max(moved, Math.hypot(p[i * 3] - q[j * 3], p[i * 3 + 1] - q[j * 3 + 1], p[i * 3 + 2] - q[j * 3 + 2]));
      extent = Math.max(extent, Math.hypot(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]));
    }
    expect(moved / extent).toBeLessThan(0.15);
  });

  it('draws linked files nearer than unlinked ones', async () => {
    const m = await model();
    const p = await place(m, all(m), { forces: FORCES, weights: WEIGHTS }, pause);
    const at = (path: string) => { const i = m.index.get(path)!; return [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]; };
    const d = (a: string, b: string) => Math.hypot(...at(a).map((v, k) => v - at(b)[k]));
    expect(d('server/search/rank.ts', 'server/search/store.ts')).toBeLessThan(d('server/search/rank.ts', 'web/approvals/ApprovalCard.tsx'));
  });

  it('finds the shortest way between two files and says which way each step goes', async () => {
    const m = await model();
    const path = shortestPath(m, 'web/approvals/ApprovalCard.tsx', 'server/search/index.ts', new Set(['imports', 'link']));
    expect(path.steps).toEqual([{ path: 'server/sessions/manager.ts', kind: 'imports', forward: true }, { path: 'server/search/index.ts', kind: 'imports', forward: false }]);
    expect(shortestPath(m, 'README.md', 'server/search/index.ts', new Set(['imports'])).found).toBe(false);
    expect(shortestPath(m, 'server/search/rank.ts', 'server/search/store.ts', new Set(['meaning'])).steps).toEqual([{ path: 'server/search/store.ts', kind: 'meaning', forward: true }]);
  });

  it('within the cap sends every file placed; above it only groups, a group\'s files once opened, and links between groups as counted tubes', async () => {
    const m = await model();
    const p = await place(m, all(m), { forces: FORCES, weights: WEIGHTS }, pause);
    const placed = new Map(all(m).map((i) => [i, [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]] as [number, number, number]]));
    const full = view(m, placed, spheres(m, FORCES, placed), { nodes: 100, edges: 100, open: 100 });
    expect(full.capped).toBe(false);
    expect(full.nodes).toHaveLength(FILES.length);
    expect(full.communities.every((c) => c.placed)).toBe(true);
    const tube = full.tubes.find((t) => [full.communities[t.a].name, full.communities[t.b].name].sort().join() === 'approvals,sessions')!;
    expect(tube.counts).toEqual({ imports: 1 });

    const groupsOnly = view(m, new Map(), spheres(m, FORCES, new Map()), { nodes: 5, edges: 100, open: 100 });
    expect(groupsOnly).toMatchObject({ capped: true, nodes: [], edges: [] });
    expect(groupsOnly.communities.every((c) => !c.placed && c.radius > 0)).toBe(true);
    expect(groupsOnly.tubes).toEqual(full.tubes);
    const few = view(m, placed, spheres(m, FORCES, placed), { nodes: 100, edges: 4, open: 100 });
    expect(few.edges).toHaveLength(4);
    expect(few.hiddenEdges).toBe(m.edges.length - 4);
  });
});
