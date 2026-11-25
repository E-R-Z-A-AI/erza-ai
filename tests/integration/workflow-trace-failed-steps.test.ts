import { afterEach, describe, expect, it } from 'vitest';
import { runTrace } from '../../server/src/features/workflows/engine/trace.ts';
import { cel, dynamicWorld, edge, flowDef, model, state, type DynamicWorld, type ModelScript } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
const world = async (script?: ModelScript) => { const w = await dynamicWorld(script); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const slowFail = (ms = 40) => async () => { await new Promise((r) => setTimeout(r, ms)); throw new Error('broke'); };
const steps = async (w: DynamicWorld, id: string) => (await w.runs.traceSteps(id)).filter((r) => r.nodeId !== 'start');

describe('a failed step in the trace', () => {
  it('records its duration and a cost, so the totals include it', async () => {
    const w = await world(slowFail());
    const id = await w.run(w.publish(flowDef([model('m', 'out')], [edge('start', 'm'), edge('m', 'end')], state('out'))));
    await w.until(id, 'failed');
    const [row] = await steps(w, id);
    expect(row).toMatchObject({ nodeId: 'm', state: 'failed', costUsd: 0 });
    expect(row.ms).toBeGreaterThanOrEqual(30);
    const trace = await runTrace({ runs: w.runs, stepsPage: 200, depth: 1, children: 1, session: () => null }, id);
    expect(trace.totals.ms).toBeGreaterThanOrEqual(30);
    expect(trace.totals.costUsd).toBe(0);
  });

  it('records each failed try', async () => {
    const w = await world(slowFail(25));
    const id = await w.run(w.publish(flowDef([model('m', 'out', 'go', { retry: { max: 1, backoffMs: 0, onlyIdempotent: false } })], [edge('start', 'm'), edge('m', 'end')], state('out'))));
    await w.until(id, 'failed');
    const rows = await steps(w, id);
    expect(rows.map((r) => r.attempt)).toEqual([1, 2]);
    for (const r of rows) { expect(r.ms).toBeGreaterThanOrEqual(15); expect(r.costUsd).toBe(0); }
  });

  it('keeps the cost of a step whose answer then missed its expectation', async () => {
    const w = await world(() => 'fine');
    const def = flowDef([model('m', 'out', 'go', { expects: { state: ['other'] } })], [edge('start', 'm'), edge('m', 'end')], state('out', 'other'));
    const id = await w.run(w.publish(def));
    await w.until(id, 'failed');
    expect((await steps(w, id))[0]).toMatchObject({ state: 'failed', costUsd: 0.01 });
    expect((await steps(w, id))[0].ms).not.toBeNull();
  });

  it('records the failed child step woken after a map parked', async () => {
    const w = await world(() => { throw new Error('item broke'); });
    const kid = w.publish(flowDef([model('k', 'out')], [edge('start', 'k'), edge('k', 'end')], state('out')), 'kid');
    const def = flowDef([{ id: 'm', type: 'flow.map', config: { items: cel('inputs.items'), workflowId: kid, output: 'r' } }], [edge('start', 'm'), edge('m', 'end')], { r: { schema: { type: 'array' }, reducer: 'last' } });
    const id = await w.run(w.publish(def), { items: [1] });
    await w.until(id, 'failed');
    expect((await steps(w, id)).find((r) => r.nodeId === 'm')?.ms).not.toBeNull();
  }, 60_000);
});
