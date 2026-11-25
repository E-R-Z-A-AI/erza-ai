import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { cel, dynamicWorld, edge, flowDef, model, obj, state, type DynamicWorld, type ModelScript } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
const world = async (script?: ModelScript) => { const w = await dynamicWorld(script); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const itemOf = (prompt: string) => Number(/work (\d+)/.exec(prompt)![1]);
const child = () => flowDef([model('m', 'out', 'work {{ inputs.item }}')], [edge('start', 'm'), edge('m', 'end')], state('out'));
const mapper = (workflowId: string | { lang: 'cel'; src: string }, more: Record<string, unknown> = {}, onNode: Record<string, unknown> = {}) => flowDef(
  [{ id: 'fan', type: 'flow.map', config: { items: cel('inputs.items'), workflowId, output: 'results', errors: 'failed', ...more }, ...onNode }],
  [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: { type: 'array' }, reducer: 'last' }, failed: { schema: { type: 'array' }, reducer: 'last' } },
);
const outs = (results: unknown) => (results as ({ out: string } | null)[]).map((r) => r?.out ?? null);

describe('flow.map', () => {
  it('runs the child once per item, at most `concurrency` at a time, and keeps the results in item order', async () => {
    let inflight = 0;
    let peak = 0;
    const w = await world(async (req) => {
      const n = itemOf(req.prompt);
      inflight += 1; peak = Math.max(peak, inflight);
      await new Promise((r) => setTimeout(r, 80 - n * 15));
      inflight -= 1;
      return `r${n}`;
    });
    const kid = w.publish(child(), 'kid');
    const id = await w.run(w.publish(mapper(kid, { concurrency: 2 })), { items: [1, 2, 3, 4, 5] });
    const done = await w.until(id, 'finished');
    expect(outs(done.values.results)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
    expect(done.values.failed).toEqual([]);
    expect(peak).toBe(2);
    expect((await w.runsOf(kid)).filter((r) => r.parentRunId === id)).toHaveLength(5);
  }, 90_000);

  it('caps concurrency at the configured maximum however much the step asks for', async () => {
    let inflight = 0;
    let peak = 0;
    const w = await world(async (req) => { inflight += 1; peak = Math.max(peak, inflight); await new Promise((r) => setTimeout(r, 400)); inflight -= 1; return `r${itemOf(req.prompt)}`; });
    const kid = w.publish(child(), 'kid');
    await w.until(await w.run(w.publish(mapper(kid, { concurrency: 50 })), { items: [1, 2, 3, 4, 5, 6] }), 'finished');
    expect(peak).toBe(3);
  }, 90_000);

  it('takes the workflow from an expression and an item expression for the child input', async () => {
    const w = await world((req) => `got ${req.prompt.match(/work (\S+)/)![1]}`);
    const kid = w.publish(flowDef([model('m', 'out', 'work {{ inputs.label }}')], [edge('start', 'm'), edge('m', 'end')], state('out')), 'kid');
    const def = mapper(cel('inputs.target'), { input: { label: cel('item.name + "-" + string(index)') } });
    const done = await w.until(await w.run(w.publish(def), { target: kid, items: [{ name: 'a' }, { name: 'b' }] }), 'finished');
    expect(outs(done.values.results)).toEqual(['got a-0', 'got b-1']);
  }, 60_000);

  it('collect-errors records the failed items and goes on with the rest', async () => {
    const w = await world((req) => { const n = itemOf(req.prompt); if (n === 2) throw new Error('item two broke'); return `r${n}`; });
    const kid = w.publish(child(), 'kid');
    const done = await w.until(await w.run(w.publish(mapper(kid, { onItemError: 'collect-errors' })), { items: [1, 2, 3] }), 'finished');
    expect(outs(done.values.results)).toEqual(['r1', null, 'r3']);
    expect(done.values.failed).toEqual([{ index: 1, error: expect.stringContaining('item two broke') }]);
  }, 60_000);

  it('fail-fast fails the step and cancels the items still running; onError route catches it', async () => {
    const hold = new Promise<string>(() => {});
    const w = await world((req) => { const n = itemOf(req.prompt); if (n === 1) throw new Error('first broke'); return hold; });
    const kid = w.publish(child(), 'kid');
    const failed = await w.until(await w.run(w.publish(mapper(kid, { concurrency: 2 })), { items: [1, 2, 3] }), 'failed');
    expect(failed.failure).toContain('first broke');
    const kids = await w.runsOf(kid);
    await w.waitFor(async () => (await w.runsOf(kid)).every((r) => r.status === 'failed' || r.status === 'cancelled'));
    expect(kids.length).toBeLessThanOrEqual(2);
  }, 60_000);

  it('a failed item takes the node\'s error route', async () => {
    const w = await world(() => { throw new Error('nope'); });
    const kid = w.publish(child(), 'kid');
    const def = mapper(kid, {}, { onError: { route: 'oops' } });
    def.nodes.push({ id: 'note', type: 'data.set', config: { key: 'results', value: cel('"routed"') } });
    def.edges = [edge('start', 'fan'), edge('fan', 'end'), edge('fan', 'note', 'oops'), edge('note', 'end')];
    expect((await w.until(await w.run(w.publish(def), { items: [1] }), 'finished')).values.results).toBe('routed');
  }, 60_000);

  it('refuses a list longer than the limit', async () => {
    const w = await world();
    const kid = w.publish(child(), 'kid');
    const failed = await w.until(await w.run(w.publish(mapper(kid)), { items: [1, 2, 3, 4, 5, 6, 7] }), 'failed');
    expect(failed.failure).toContain('at most 6');
  }, 60_000);

  it('an empty list finishes at once with an empty result', async () => {
    const w = await world();
    const kid = w.publish(child(), 'kid');
    expect((await w.until(await w.run(w.publish(mapper(kid)), { items: [] }), 'finished')).values.results).toEqual([]);
  }, 60_000);

  it('survives a kill mid-map: finished items are not run again and every item gets exactly one child run', async () => {
    const seen: number[] = [];
    const blocked = new Promise<string>(() => {});
    const w = await world((req) => { const n = itemOf(req.prompt); seen.push(n); return n >= 2 ? blocked : `r${n}`; });
    const kid = w.publish(child(), 'kid');
    const id = await w.run(w.publish(mapper(kid, { concurrency: 2 })), { items: [0, 1, 2, 3] });
    await w.waitFor(async () => seen.includes(2) && seen.includes(3));
    expect(seen.filter((n) => n < 2)).toEqual([0, 1]);
    await w.kill();
    w.setModel((req) => { const n = itemOf(req.prompt); seen.push(n); return `r${n}`; });
    const done = await w.waitFor(async () => { await w.service.sweep(); const s = await w.state(id); return s.status === 'finished' ? s : null; }, 40_000);
    expect(outs(done.values.results)).toEqual(['r0', 'r1', 'r2', 'r3']);
    expect(seen.filter((n) => n === 0)).toHaveLength(1);
    expect(seen.filter((n) => n === 1)).toHaveLength(1);
    expect((await w.runsOf(kid)).filter((r) => r.parentRunId === id)).toHaveLength(4);
  }, 120_000);

  it('a map parked in the old shape, with its items inside the run row, goes on and finishes', async () => {
    let release: (v: void) => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const w = await world(async (req) => { const n = itemOf(req.prompt); if (n >= 2) await gate; return `r${n}`; });
    const kid = w.publish(child(), 'kid');
    const id = await w.run(w.publish(mapper(kid, { concurrency: 2 })), { items: [0, 1, 2, 3, 4] });
    const db = await w.databases.store('structured');
    const parkedNow = async () => { const r = (await db.query<{ vars: unknown }>('SELECT vars FROM run WHERE id = $1', [id]))[0]; return Object.keys(((typeof r.vars === 'string' ? JSON.parse(r.vars) : r.vars) as { parked?: object }).parked ?? {}).length > 0; };
    await w.waitFor(async () => (await w.runsOf(kid)).length === 4 && await parkedNow());
    const rows = await db.query<{ idx: number; input: unknown; state: string; child_run_id: string | null; result: unknown }>('SELECT idx, input, state, child_run_id, result FROM run_map_item WHERE run_id = $1 ORDER BY idx', [id]);
    expect(rows).toHaveLength(5);
    const run = (await db.query<{ vars: unknown }>('SELECT vars FROM run WHERE id = $1', [id]))[0];
    const vars = (typeof run.vars === 'string' ? JSON.parse(run.vars) : run.vars) as { parked: Record<string, { state: Record<string, unknown> }> };
    const parked = Object.values(vars.parked)[0];
    const started: Record<string, string> = {};
    const results: Record<string, unknown> = {};
    for (const r of rows) { if (r.child_run_id) started[r.idx] = r.child_run_id; if (r.state === 'done') results[r.idx] = r.result; }
    parked.state = { ...parked.state, next: Object.keys(started).length, inputs: rows.map((r) => r.input), started, results, errors: {} };
    await db.run('UPDATE run SET vars = $2 WHERE id = $1', [id, JSON.stringify(vars)]);
    await db.run('DELETE FROM run_map_item WHERE run_id = $1', [id]);
    release();
    const done = await w.waitFor(async () => { await w.service.sweep(); const st = await w.state(id); return st.status === 'finished' ? st : null; }, 40_000);
    expect(outs(done.values.results)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4']);
    expect((await w.runsOf(kid)).filter((r) => r.parentRunId === id)).toHaveLength(5);
  }, 120_000);

  it('cancelling the parent cancels the items in flight', async () => {
    const blocked = new Promise<string>(() => {});
    const w = await world(() => blocked);
    const kid = w.publish(child(), 'kid');
    const id = await w.run(w.publish(mapper(kid)), { items: [1, 2] });
    await w.waitFor(async () => (await w.runsOf(kid)).length === 2);
    await w.service.cancel(id, PERSONAL_SCOPE, 'stop');
    await w.waitFor(async () => (await w.runsOf(kid)).every((r) => r.status === 'cancelled'));
    expect((await w.state(id)).status).toBe('cancelled');
  }, 60_000);

  it('the map and its child state never merge: the parent keeps only the collected list', async () => {
    const w = await world((req) => `r${itemOf(req.prompt)}`);
    const kid = w.publish(child(), 'kid');
    const done = await w.until(await w.run(w.publish(mapper(kid)), { items: [1] }), 'finished');
    expect(Object.keys(done.values).sort()).toEqual(['failed', 'results']);
    expect(obj).toBeDefined();
  }, 60_000);
});
