import { describe, expect, it } from 'vitest';
import type { KnowledgeMapEdge, KnowledgeMapLevel, KnowledgeMapPart } from '../../contracts/api.ts';
import { cellGroups, weightOf } from '../../web/src/features/knowledge/map/cells.ts';
import { fitPath, labelShow, middle, needsCallout } from '../../web/src/features/knowledge/map/labels.ts';
import { memberOf, pairsOf } from '../../web/src/features/knowledge/map/links.ts';
import { allot, groups, sides } from '../../web/src/features/knowledge/map/neighbourhood.ts';
import { connectionsOf, foldSmall, SMALL } from '../../web/src/features/knowledge/map/smallParts.ts';
import { nested, squarify } from '../../web/src/features/knowledge/map/treemap.ts';
import { clampView, zoomAt } from '../../web/src/features/knowledge/map/viewport.ts';

const chars = (t: string) => t.length;
const part = (path: string, files: number, own = false): KnowledgeMapPart => ({ key: own ? `${path}/*` : path, path, own, files, bytes: 0, types: { ts: files }, folders: 0, inner: 0 });
const level = (parts: KnowledgeMapPart[], files: string[] = [], path = '.'): KnowledgeMapLevel => ({
  path, totalFiles: 0, parts, directFiles: files.length, links: [], outside: [],
  files: files.map((p) => ({ path: p, type: 'md', bytes: 1, folder: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.', degree: 0 })),
});

describe('the treemap', () => {
  const items = [5, 3, 2, 1, 1].map((weight, i) => ({ item: `p${i}`, weight }));
  const area = { x: 0, y: 0, w: 600, h: 400 };

  it('fills the area with cells sized by weight, none overlapping, the same every time', () => {
    const cells = squarify(items, area);
    expect(cells.reduce((s, c) => s + c.rect.w * c.rect.h, 0)).toBeCloseTo(600 * 400, 3);
    cells.forEach((c, i) => expect(c.rect.w * c.rect.h).toBeCloseTo((600 * 400 * items[i].weight) / 12, 3));
    for (const a of cells) for (const b of cells) {
      if (a === b) continue;
      const apart = a.rect.x + a.rect.w <= b.rect.x + 1e-6 || b.rect.x + b.rect.w <= a.rect.x + 1e-6 || a.rect.y + a.rect.h <= b.rect.y + 1e-6 || b.rect.y + b.rect.h <= a.rect.y + 1e-6;
      expect(apart).toBe(true);
    }
    expect(squarify(items, area)).toEqual(cells);
    expect(squarify([], area)).toEqual([]);
  });

  it('keeps cells near square and leaves a gap between them', () => {
    const cells = squarify(items, area, 4);
    for (const c of cells) expect(Math.max(c.rect.w / c.rect.h, c.rect.h / c.rect.w)).toBeLessThan(3);
    expect(cells[0].rect.x).toBe(2);
  });

  it('draws a group under a heading strip, and a group of one as its item alone', () => {
    const { cells, frames } = nested([{ name: 'server', items: [{ item: 'a', weight: 3 }, { item: 'b', weight: 1 }] }, { name: 'docs', items: [{ item: 'c', weight: 1 }] }], area, 4, 20);
    expect(frames.map((f) => f.name)).toEqual(['server']);
    expect(cells.map((c) => c.item)).toEqual(['a', 'b', 'c']);
    expect(Math.min(...cells.slice(0, 2).map((c) => c.rect.y))).toBeGreaterThanOrEqual(frames[0].rect.y + 20);
  });
});

describe('labels', () => {
  it('shortens in the middle, keeping the start and the end', () => {
    expect(middle('knowledge-map.test.ts', 30, chars)).toBe('knowledge-map.test.ts');
    expect(middle('knowledge-map.test.ts', 12, chars)).toBe('know…test.ts');
    expect(middle('abc', 0, chars)).toBe('');
  });

  it('gives up the folder part of a path before its name', () => {
    expect(fitPath('server/src/', 'features', 40, chars)).toEqual({ prefix: 'server/src/', name: 'features' });
    expect(fitPath('server/src/features/', 'knowledge', 16, chars)).toEqual({ prefix: 'se…res/', name: 'knowledge' });
    expect(fitPath('server/src/', 'knowledge', 9, chars)).toEqual({ prefix: '', name: 'knowledge' });
    expect(fitPath('server/src/', 'knowledge', 6, chars)).toEqual({ prefix: '', name: 'kn…dge' });
  });

  it('labels a cell by the room it has, and floats the label of a small one only when pointed at', () => {
    const rule = { minWidth: 28, line: 17, pad: 8 };
    expect(labelShow({ w: 40, h: 30 }, rule)).toBe('none');
    expect(labelShow({ w: 80, h: 36 }, rule)).toBe('name');
    expect(labelShow({ w: 80, h: 60 }, rule)).toBe('name+detail');
    expect(needsCallout('none', true)).toBe(true);
    expect(needsCallout('none', false)).toBe(false);
    expect(needsCallout('name', true)).toBe(false);
  });
});

describe('parts in the picture', () => {
  it('groups parts by their first folder, names them within it, and gives small parts room', () => {
    const groups = cellGroups(level([part('server/src/features', 200), part('server/src/shared', 10), part('server', 1, true), part('contracts', 1), part('.', 3, true)]), 0.1);
    expect(groups.map((g) => [g.name, g.items.map((i) => `${i.label.prefix}${i.label.name}`)])).toEqual([
      ['server/', ['src/features', 'src/shared', 'own files']], ['/', ['Top-level files']], ['contracts/', ['contracts']],
    ]);
    const weights = groups.flatMap((g) => g.items.map((i) => i.weight));
    expect(Math.min(...weights)).toBeCloseTo([200, 10, 1, 1, 3].reduce((s, n) => s + weightOf(n), 0) * 0.1, 6);
    expect(weights[0]).toBeCloseTo(weightOf(200), 6);
  });

  it('draws files from several folders under each folder, and files of one folder without a heading', () => {
    const mixed = cellGroups(level([], ['docs/a.md', 'docs/b.md', 'README.md']));
    expect(mixed.map((g) => [g.name, g.items.length])).toEqual([['docs/', 2], ['files here', 1]]);
    expect(cellGroups(level([], ['a.md', 'b.md'])).map((g) => g.name)).toEqual(['', '']);
  });

  it('places a found file in the part that holds it, or on itself when it is shown', () => {
    const l = level([part('web/src/features', 10), part('web/src', 2, true), part('docs', 3)], ['README.md']);
    expect(memberOf(l, 'web/src/features/map/x.ts')).toBe('web/src/features');
    expect(memberOf(l, 'web/src/main.tsx')).toBe('web/src/*');
    expect(memberOf(l, 'README.md')).toBe('README.md');
    expect(memberOf(l, 'cli/x.ts')).toBeNull();
  });

  it('adds up the kinds between two things, strongest first', () => {
    const links = [
      { from: 'a', to: 'b', kind: 'imports' as const, count: 5, via: [] }, { from: 'b', to: 'a', kind: 'imports' as const, count: 1, via: [] },
      { from: 'a', to: 'c', kind: 'meaning' as const, count: 3, via: [] }, { from: 'c', to: 'd', kind: 'link' as const, count: 1, via: [] },
    ];
    const pairs = pairsOf(links, new Set(['imports', 'meaning', 'link']));
    expect(pairs.map((p) => `${p.a}-${p.b}:${p.count}`)).toEqual(['a-b:6', 'a-c:3', 'c-d:1']);
    expect(pairsOf(links, new Set(['link'])).map((p) => p.count)).toEqual([1]);
  });

  it('folds parts under a share into one cell, and counts connections to a folded part under it', () => {
    const part = (key: string, files: number) => ({ key, path: key, own: false, files, bytes: 0, types: { ts: files }, folders: 1, inner: 0 });
    const level = { path: '.', totalFiles: 100, parts: [part('big', 90), part('s1', 4), part('s2', 6)], files: [], directFiles: 0, links: [], outside: [] };
    const { level: folded, small } = foldSmall(level, 0.05);
    expect(small).toEqual([]);
    expect(folded).toBe(level);
    const both = foldSmall(level, 0.1);
    expect(both.small.map((p) => p.key)).toEqual(['s1', 's2']);
    expect(both.level.parts.map((p) => [p.key, p.files])).toEqual([['big', 90], [SMALL, 10]]);
    const pairs = [{ a: 'big', b: 's1', count: 3, links: [] }, { a: 'big', b: 's2', count: 4, links: [] }, { a: 's1', b: 's2', count: 9, links: [] }];
    expect([...connectionsOf(pairs, 'big', new Set(['s1', 's2']))]).toEqual([[SMALL, 7]]);
  });
});

describe('the neighbourhood of one file', () => {
  const e = (from: string, to: string, kind: KnowledgeMapEdge['kind'], weight = 1) => ({ from, to, kind, weight, via: [], path: from === 'f' ? to : from });
  const edges = [e('a', 'f', 'imports'), e('b', 'f', 'imports'), e('f', 'c', 'imports'), e('d', 'f', 'link'), e('f', 's', 'meaning', 0.8), e('f', 't', 'meaning', 0.9)];

  it('names each neighbour by how it relates, in plain words, strongest first', () => {
    const g = groups(edges, 'f', new Set(['imports', 'link', 'meaning', 'entity']));
    expect(g.map((x) => [x.label, x.items.map((i) => i.path)])).toEqual([
      ['Is used by', ['a', 'b']], ['Is mentioned by', ['d']], ['Uses', ['c']], ['Similar in meaning', ['t', 's']],
    ]);
    expect(groups(edges, 'f', new Set(['link'])).map((x) => x.relation)).toEqual(['mentionedBy']);
  });

  it('puts what points at the file on one side, what it points at on the other, and meaning where there is room', () => {
    const { start, end } = sides(groups(edges, 'f', new Set(['imports', 'link', 'meaning'])), 20);
    expect(start.map((s) => s.relation)).toEqual(['usedBy', 'mentionedBy']);
    expect(end.map((s) => s.relation)).toEqual(['uses', 'similar']);
  });

  it('keeps every group a heading and a row, ending a cut group on a count of the rest', () => {
    expect(allot([10, 1], 20)).toEqual([{ shown: 10, more: 0 }, { shown: 1, more: 0 }]);
    expect(allot([10, 4], 8)).toEqual([{ shown: 2, more: 8 }, { shown: 2, more: 2 }]);
    expect(allot([30], 6)).toEqual([{ shown: 4, more: 26 }]);
  });
});

describe('zoom and pan', () => {
  const size = { w: 800, h: 500 };
  it('never zooms out past the fitted picture nor pans past its edges, and zooms about the pointer', () => {
    expect(clampView({ k: 0.5, x: 10, y: 10 }, size, 8)).toEqual({ k: 1, x: 0, y: 0 });
    expect(clampView({ k: 2, x: -2000, y: 50 }, size, 8)).toEqual({ k: 2, x: -800, y: 0 });
    const v = zoomAt({ k: 1, x: 0, y: 0 }, 2, { x: 400, y: 250 }, size, 8);
    expect(v).toEqual({ k: 2, x: -400, y: -250 });
    expect(zoomAt(v, 100, { x: 0, y: 0 }, size, 8).k).toBe(8);
  });
});
