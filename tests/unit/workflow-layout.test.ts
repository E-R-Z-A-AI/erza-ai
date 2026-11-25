import { describe, expect, it } from 'vitest';
import { duplicateNodes } from '../../web/src/features/workflows/duplicate.ts';
import { hasMissing, tidy } from '../../web/src/features/workflows/layout.ts';
import { SAMPLE } from '../support/workflow-sample.ts';

const SPACE = { nodeGap: 48, rankGap: 120, width: 232, labelWidth: 150, grid: 24 };
const NODE_W = SPACE.width;

describe('tidy', () => {
  it('lays the steps out left to right, with a shared end after both paths into it', () => {
    const at = tidy(SAMPLE, SPACE);
    expect(Object.keys(at).sort()).toEqual(SAMPLE.nodes.map((n) => n.id).sort());
    expect(at.start).toEqual({ x: 0, y: 0 });
    expect(at.write.x).toBeGreaterThanOrEqual(NODE_W);
    expect(at.end.x).toBeGreaterThan(at.done.x);
  });

  it('spreads the branches of a step vertically and keeps every position on the grid', () => {
    const def = structuredClone(SAMPLE);
    def.nodes.push({ id: 'side', type: 'board.card', config: { status: 'todo' } });
    def.edges.push({ from: 'approve', fromPort: 'approved', to: 'side', toPort: 'in' });
    const at = tidy(def, SPACE);
    expect(at.side.x).toBe(at.review.x);
    expect(at.side.y).not.toBe(at.review.y);
    for (const p of Object.values(at)) { expect(p.x % SPACE.grid).toBe(0); expect(p.y % SPACE.grid).toBe(0); }
  });

  it('never lets two steps overlap, even when a connection points at a missing step', () => {
    const def = structuredClone(SAMPLE);
    def.edges.push({ from: 'write', fromPort: 'next', to: 'ghost', toPort: 'in' });
    const at = Object.values(tidy(def, SPACE));
    for (const a of at) for (const b of at) if (a !== b) expect(Math.abs(a.x - b.x) >= NODE_W || Math.abs(a.y - b.y) >= 64).toBe(true);
  });

  it('survives a loop back to an earlier step', () => {
    const def = structuredClone(SAMPLE);
    def.edges.push({ from: 'done', fromPort: 'next', to: 'write', toPort: 'in' });
    expect(Object.keys(tidy(def, SPACE))).toHaveLength(def.nodes.length);
  });
});

describe('hasMissing', () => {
  it('is true while any step has no saved position', () => {
    expect(hasMissing(SAMPLE, {})).toBe(true);
    const all = Object.fromEntries(SAMPLE.nodes.map((n, i) => [n.id, { x: i * 240, y: 0 }]));
    expect(hasMissing(SAMPLE, all)).toBe(false);
    expect(hasMissing(SAMPLE, { ...all, write: undefined as never })).toBe(true);
  });
});

describe('duplicateNodes', () => {
  const doc = { def: SAMPLE, layout: { nodes: { write: { x: 100, y: 100 }, approve: { x: 400, y: 100 } } } };

  it('copies steps under fresh names, offset, with the connections between them only', () => {
    const r = duplicateNodes(doc, ['write', 'approve'], { x: 48, y: 48 });
    expect(r.ids).toEqual(['write2', 'approve2']);
    expect(r.doc.layout.nodes.write2).toEqual({ x: 148, y: 148 });
    const added = r.doc.def.edges.slice(SAMPLE.edges.length);
    expect(added).toEqual([{ from: 'write2', fromPort: 'next', to: 'approve2', toPort: 'in' }]);
    expect(r.doc.def.nodes.find((n) => n.id === 'write2')!.config).toEqual(SAMPLE.nodes.find((n) => n.id === 'write')!.config);
    expect(r.doc.def.nodes.find((n) => n.id === 'write2')!.config).not.toBe(SAMPLE.nodes.find((n) => n.id === 'write')!.config);
  });

  it('numbers past an existing copy and never copies a start step', () => {
    const once = duplicateNodes(doc, ['write'], { x: 0, y: 0 });
    expect(duplicateNodes(once.doc, ['write', 'start'], { x: 0, y: 0 }).ids).toEqual(['write3']);
  });
});

describe('hasMissing with positions piled on one spot', () => {
  it('counts a layout where every step sits at the same point as having none', () => {
    const piled = Object.fromEntries(SAMPLE.nodes.map((n) => [n.id, { x: 0, y: 0 }]));
    expect(hasMissing(SAMPLE, piled)).toBe(true);
    expect(hasMissing(SAMPLE, { ...piled, end: { x: 240, y: 0 } })).toBe(false);
  });
});
