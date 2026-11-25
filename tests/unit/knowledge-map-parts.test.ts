import { describe, expect, it } from 'vitest';
import type { KnowledgeMapEdge, KnowledgeMapNode } from '../../contracts/api.ts';
import { find, focus } from '../../server/src/features/knowledge/map/focus.ts';
import { type Graph, mapEdges } from '../../server/src/features/knowledge/map/graph.ts';
import { levels, partition, tree } from '../../server/src/features/knowledge/map/parts.ts';

const file = (path: string): KnowledgeMapNode => ({ path, type: path.slice(path.lastIndexOf('.') + 1), bytes: 10, folder: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.', degree: 0 });
const graphOf = (paths: string[], edges: [string, string, KnowledgeMapEdge['kind']][] = []): Graph => ({
  nodes: new Map(paths.map((p) => [p, file(p)])), unresolvedImports: 0,
  edges: edges.map(([from, to, kind]) => ({ from, to, kind, weight: 1, via: kind === 'entity' ? ['Lena Haddad'] : [] })),
});
const many = (folder: string, n: number) => Array.from({ length: n }, (_, i) => `${folder}/f${i}.ts`);
const LIMITS = { parts: 3, files: 300, links: 100, filesFirst: 0 };

describe('choosing the parts of a project', () => {
  it('skips folders that only hold one folder, and splits the largest part while the budget allows', () => {
    const t = tree([...many('server/src/features/a', 20), ...many('server/src/features/b', 10), ...many('server/src/shared', 6), ...many('docs', 4), 'README.md'].map(file));
    const keys = (max: number) => partition(t, '.', max, true).map((i) => (i.own ? `${i.path}/*` : i.path));
    expect(keys(3)).toEqual(['server/src', 'docs', './*']);
    expect(keys(4)).toEqual(['server/src/features', 'server/src/shared', 'docs', './*']);
    expect(keys(6)).toEqual(['server/src/features/a', 'server/src/features/b', 'server/src/shared', 'docs', './*']);
  });

  it('does not split a part smaller than an even share of the files', () => {
    const t = tree([...many('big', 40), ...many('small/x', 2), ...many('small/y', 2)].map(file));
    expect(partition(t, '.', 10, true).map((i) => i.path)).toEqual(['big', 'small']);
  });

  it('keeps a small project to a handful of parts however many folders it has', () => {
    const paths = Array.from({ length: 12 }, (_, i) => many(`docs/topic${i}`, 3)).flat();
    const t = tree([...paths, 'src/a.py', 'README.md'].map(file));
    expect(partition(t, '.', 24, true).map((i) => i.path)).toEqual(['docs', '.', 'src']);
    expect(partition(tree(many('notes', 400).concat(Array.from({ length: 30 }, (_, i) => `n/s${i}/x.md`)).map(file)), '.', 24, true).length).toBeLessThanOrEqual(24);
  });

  it('gives the same parts for the same files in any order', () => {
    const paths = [...many('a/x', 5), ...many('a/y', 7), ...many('b', 3), 'c.md'];
    const one = partition(tree(paths.map(file)), '.', 5, true);
    const two = partition(tree([...paths].reverse().map(file)), '.', 5, true);
    expect(two).toEqual(one);
  });
});

describe('a level of the map', () => {
  const graph = graphOf([...many('web/features', 3), ...many('web/shared', 2), 'contracts/api.ts', 'notes/a.md', 'notes/b.md'], [
    ['web/features/f0.ts', 'web/shared/f0.ts', 'imports'], ['web/features/f0.ts', 'web/shared/f0.ts', 'link'], ['web/features/f1.ts', 'web/shared/f1.ts', 'imports'],
    ['web/features/f0.ts', 'contracts/api.ts', 'imports'], ['web/features/f0.ts', 'web/features/f1.ts', 'imports'], ['notes/a.md', 'notes/b.md', 'entity'],
  ]);

  it('counts the connections between parts once per kind, a code import not also as a mention', () => {
    const top = levels(graph, LIMITS)('.');
    expect(top.parts.map((p) => [p.key, p.files])).toEqual([['web', 5], ['notes', 2], ['contracts', 1]]);
    expect(top.links).toEqual([{ from: 'web', to: 'contracts', kind: 'imports', count: 1, via: [] }]);
    expect(top.parts.find((p) => p.key === 'web')).toMatchObject({ inner: 3, types: { ts: 5 }, folders: 2 });
    expect(top.parts.find((p) => p.key === 'notes')).toMatchObject({ inner: 1 });
    expect(mapEdges(graph).filter((e) => e.kind === 'link')).toEqual([]);
  });

  it('opens a part with its sub-parts, its own files and the connections leaving it', () => {
    const web = levels(graph, LIMITS)('web');
    expect(web.parts.map((p) => p.key)).toEqual(['web/features', 'web/shared']);
    expect(web.links).toEqual([{ from: 'web/features', to: 'web/shared', kind: 'imports', count: 2, via: [] }]);
    expect(web.outside).toEqual([{ from: 'web/features', to: 'contracts', kind: 'imports', count: 1, via: [] }]);
    const features = levels(graph, LIMITS)('web/features');
    expect(features.files.map((f) => [f.path, f.degree])).toEqual([['web/features/f0.ts', 3], ['web/features/f1.ts', 2], ['web/features/f2.ts', 0]]);
    expect(features.links).toEqual([{ from: 'web/features/f0.ts', to: 'web/features/f1.ts', kind: 'imports', count: 1, via: [] }]);
  });

  it('opens a folder\'s own files alone, caps the files shown, and answers an unknown folder with nothing', () => {
    const g = graphOf(['README.md', 'a.md', 'docs/x.md']);
    expect(levels(g, LIMITS)('./*')).toMatchObject({ path: './*', totalFiles: 2, parts: [], files: [{ path: 'a.md' }, { path: 'README.md' }] });
    expect(levels(g, { ...LIMITS, files: 1 })('./*')).toMatchObject({ directFiles: 2, files: [{ path: 'a.md' }] });
    expect(levels(g, LIMITS)('nowhere')).toMatchObject({ totalFiles: 0, parts: [], files: [] });
  });

  it('shows every file of a small enough folder, sub-folders included, instead of its parts', () => {
    const at = levels(graph, { ...LIMITS, filesFirst: 8 });
    expect(at('.')).toMatchObject({ parts: [], directFiles: 8, totalFiles: 8 });
    expect(at('.').links).toContainEqual({ from: 'web/features/f0.ts', to: 'contracts/api.ts', kind: 'imports', count: 1, via: [] });
    expect(levels(graph, { ...LIMITS, filesFirst: 7 })('.').parts.length).toBe(3);
  });

  it('shows a flat folder\'s files directly instead of one part holding them all', () => {
    const top = levels(graphOf(['a.md', 'b.md', 'c.md']), LIMITS)('.');
    expect(top.parts).toEqual([]);
    expect(top.files.map((f) => f.path)).toEqual(['a.md', 'b.md', 'c.md']);
  });
});

describe('one file in focus', () => {
  const graph = graphOf(['a.ts', 'b.ts', 'c.ts', 'notes/plan.md', 'notes/z.md'], [
    ['b.ts', 'a.ts', 'imports'], ['b.ts', 'a.ts', 'link'], ['c.ts', 'b.ts', 'imports'], ['notes/plan.md', 'a.ts', 'link'], ['a.ts', 'notes/z.md', 'entity'],
  ]);

  it('lists every connection once and what a change would touch, two steps out, each through the file that leads to it', () => {
    const f = focus(graph, 'a.ts', 10, 10);
    expect(f.neighbours.map((n) => `${n.kind}:${n.path}`).sort()).toEqual(['entity:notes/z.md', 'imports:b.ts', 'link:notes/plan.md']);
    expect(f.impact.direct.map((d) => `${d.path}:${d.kind}`).sort()).toEqual(['b.ts:imports', 'notes/plan.md:link']);
    expect(f.impact.further).toEqual([{ path: 'c.ts', depth: 2, kind: 'imports', through: 'b.ts' }]);
    expect(focus(graph, 'a.ts', 1, 10)).toMatchObject({ totalNeighbours: 3, neighbours: [{}] });
    expect(focus(graph, 'missing.ts', 10, 10)).toMatchObject({ file: null, neighbours: [], impact: { direct: [], further: [] } });
  });

  it('finds files by name first, then by path, shorter paths first', () => {
    expect(find(graph, 'plan', 10).matches.map((m) => m.path)).toEqual(['notes/plan.md']);
    expect(find(graph, 'NOTES', 10)).toMatchObject({ total: 2, matches: [{ path: 'notes/z.md' }, { path: 'notes/plan.md' }] });
    expect(find(graph, '.ts', 2)).toMatchObject({ total: 3, matches: [{ path: 'a.ts' }, { path: 'b.ts' }] });
  });
});
