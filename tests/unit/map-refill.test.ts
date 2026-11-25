import { describe, expect, it } from 'vitest';
import type { DynamicBindings } from '../../server/src/features/workflows/engine/dynamic-port.ts';
import type { MapItemRow, MapItemWrite } from '../../server/src/features/workflows/engine/map-store.ts';
import type { ReadyItem } from '../../server/src/features/workflows/engine/project-port.ts';
import type { NodeContext } from '../../server/src/features/workflows/engine/steps.ts';
import type { MapConfig } from '../../server/src/features/workflows/nodes/flow/map/items.ts';
import { refill } from '../../server/src/features/workflows/nodes/flow/map/refill.ts';

const ready = (id: string): ReadyItem => ({ cardId: id, label: `P-${id}`, title: id, writes: [] });

// The map's rows kept in memory; an append of indexes already there adds nothing, as the store's insert does.
function world(o: { rows?: MapItemRow[]; board: string[]; mapMax?: number; cardsPerRun?: number; left?: number }) {
  const rows: MapItemRow[] = [...(o.rows ?? [])];
  const asked: Record<string, unknown>[] = [];
  const items = {
    progress: async () => ({ n: rows.length, settled: rows.filter((r) => !['new', 'started'].includes(r.state)).length, started: rows.filter((r) => r.state === 'started').length }),
    rows: async () => rows,
    append: async (_r: string, _k: string, from: number, add: MapItemWrite[]) => { add.forEach((a, k) => { if (!rows.some((r) => r.idx === from + k)) rows.push({ idx: from + k, state: 'new', child: null, error: null, label: a.label ?? null, facts: a.facts ?? null, attempts: 1 }); }); },
  };
  const d = { limits: { mapMax: o.mapMax ?? 100, itemLabelChars: 80 }, items, ...(o.left === undefined ? {} : { budgetLeft: async () => o.left! }) } as unknown as DynamicBindings;
  const ctx = {
    run: { id: 'run', projectId: 'p' }, node: { id: 'fan' },
    evaluate: (e: { src: string }, vars: { item: ReadyItem }) => (e.src === 'card' ? vars.item.cardId : vars.item.label),
    bindings: { project: { limits: { cardsPerRun: o.cardsPerRun ?? 50 }, ready: async (q: Record<string, unknown>) => { asked.push(q); return o.board.map(ready); } } },
  } as unknown as NodeContext;
  const c = { card: { src: 'card' }, label: { src: 'label' }, refill: { from: 'board.ready' } } as unknown as MapConfig;
  const h = { key: 'k', workflowId: 'w', concurrency: 2, failFast: false };
  return { rows, asked, run: () => refill(ctx, c, h, d) };
}

const row = (idx: number, cardId: string, state: MapItemRow['state']): MapItemRow => ({ idx, state, child: state === 'new' ? null : `c${idx}`, error: null, label: null, facts: { cardId }, attempts: 1 });

describe('flow.map refill', () => {
  it('AC-52: fills only the free places, asks the board without the cards it holds, and names the running ones', async () => {
    const w = world({ rows: [row(0, 'a', 'done'), row(1, 'b', 'started')], board: ['a', 'c', 'd'] });
    await w.run();
    expect(w.asked[0]).toMatchObject({ runId: 'run', projectId: 'p', max: 1, exclude: ['a', 'b'], running: ['b'] });
    expect(w.rows.map((r) => [r.idx, r.facts?.cardId, r.label])).toEqual([[0, 'a', null], [1, 'b', null], [2, 'c', 'P-c']]);
  });

  it('AC-52: never admits a card twice, also when a restart wakes the map again', async () => {
    const w = world({ rows: [row(0, 'a', 'done')], board: ['a', 'b'] });
    await w.run();
    await w.run();
    expect(w.rows.map((r) => r.facts?.cardId)).toEqual(['a', 'b']);
    const again = world({ rows: [row(0, 'a', 'done')], board: ['c'] });
    await Promise.all([again.run(), again.run()]);
    expect(again.rows.map((r) => r.facts?.cardId)).toEqual(['a', 'c']);
  });

  it('AC-52: stops at the concurrency, ACC_WORKFLOW_MAP_MAX, the cards per run and an empty budget', async () => {
    const full = world({ rows: [row(0, 'a', 'started'), row(1, 'b', 'new')], board: ['c'] });
    await full.run();
    expect(full.asked).toEqual([]);
    const max = world({ rows: [row(0, 'a', 'done')], board: ['b', 'c'], mapMax: 2 });
    await max.run();
    expect(max.rows).toHaveLength(2);
    const cap = world({ rows: [row(0, 'a', 'done')], board: ['b', 'c'], cardsPerRun: 1 });
    await cap.run();
    expect(cap.rows).toHaveLength(1);
    const broke = world({ rows: [row(0, 'a', 'done')], board: ['b'], left: 0 });
    await broke.run();
    expect(broke.asked).toEqual([]);
    expect(broke.rows).toHaveLength(1);
  });
});
