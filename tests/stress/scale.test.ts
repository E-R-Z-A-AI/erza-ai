import { monitorEventLoopDelay } from 'node:perf_hooks';
import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { cel, dynamicWorld, edge, flowDef, set, state, type DynamicWorld } from '../support/dynamic-world.ts';
import { tempDir } from '../support/fixture.ts';
import { chain, counts, dirBytes, heapMb, leaf, mapOf, mb, percentile, record, rssMb, scale } from './kit.ts';

type Opts = Parameters<typeof dynamicWorld>[1];
const OWNER = { id: 'owner', kind: 'person', instance: 'local' } as const;
const worlds: DynamicWorld[] = [];
const dirs = new Map<DynamicWorld, string>();
const world = async (opts: Opts = {}) => { const dataDir = tempDir('stress'); const w = await dynamicWorld(() => 'ok', { dataDir, ...opts }); worlds.push(w); dirs.set(w, dataDir); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const sizes = async (w: DynamicWorld) => ({ ...(await counts(w)), dbMb: mb(dirBytes(dirs.get(w)!)), heapMb: heapMb(), rssMb: rssMb() });

describe('many concurrent runs', () => {
  for (const n of [50, 200, 500].map((x) => scale(x, x))) {
    it(`${n} runs started at once all finish`, async () => {
      const w = await world({ engine: { stepLimit: 300, leaseMs: 5_000 } });
      const id = w.publish(chain(5));
      const heap0 = heapMb();
      const lag = monitorEventLoopDelay({ resolution: 5 });
      lag.enable();
      const t0 = Date.now();
      const started = new Map<string, number>();
      const ids = await Promise.all(Array.from({ length: n }, async () => { const t = Date.now(); const r = await w.run(id); started.set(r, t); return r; }));
      const startedMs = Date.now() - t0;
      const latencies: number[] = [];
      await Promise.all(ids.map(async (r) => { await w.until(r, 'finished', 300_000); latencies.push(Date.now() - started.get(r)!); }));
      const total = Date.now() - t0;
      lag.disable();
      const after = await sizes(w);
      expect(after.runs).toBe(n);
      record('concurrent runs', `${n} runs x 5 steps`, 'all finished', { startAllMs: startedMs, totalMs: total, perSec: Math.round((n / total) * 1000), p50Ms: percentile(latencies, 50), p95Ms: percentile(latencies, 95), loopLagP99Ms: Math.round(lag.percentile(99) / 1e6), loopLagMaxMs: Math.round(lag.max / 1e6), heapGrowMb: Math.round(after.heapMb - heap0), dbMb: after.dbMb, events: after.events, steps: after.steps });
    });
  }
});

describe('map over a long list', () => {
  const items = scale(1_000, 1_000);
  it(`a map over ${items} items finishes with results in item order`, async () => {
    const w = await world({ mapMax: 5_000, mapConcurrency: 10, mapConcurrencyMax: 20, engine: { stepLimit: 1_000, leaseMs: 5_000 } });
    w.publish(leaf(), 'leaf', PERSONAL_SCOPE, 'leaf');
    const wrote = { varsBytes: 0, varsCommits: 0 };
    let parent = '';
    const commit = w.runs.commit.bind(w.runs);
    w.runs.commit = (runId, c) => { if (c.vars !== undefined && runId === parent) { wrote.varsBytes += JSON.stringify(c.vars).length; wrote.varsCommits += 1; } return commit(runId, c); };
    const id = await w.run(w.publish(mapOf('leaf', 'inputs.xs', { concurrency: 20 })), { xs: Array.from({ length: items }, (_, i) => `i${i}`) });
    parent = id;
    const t0 = Date.now();
    const done = await w.until(id, 'finished', 600_000);
    const out = (done.output as { results: { out: string }[] }).results;
    expect(out).toHaveLength(items);
    expect(out.map((r) => r.out)).toEqual(Array.from({ length: items }, (_, i) => `i${i}`));
    const a = await sizes(w);
    record('map', `${items} items, concurrency 20`, 'finished in order', { ms: Date.now() - t0, itemsPerSec: Math.round((items / (Date.now() - t0)) * 1000), dbMb: a.dbMb, runs: a.runs, events: a.events, heapMb: a.heapMb, parentVarsWrittenMb: mb(wrote.varsBytes), parentVarsWrites: wrote.varsCommits });
  });

  it(`a map over ${items} items of 4 KB each finishes with results in item order`, async () => {
    const w = await world({ mapMax: 5_000, mapConcurrency: 10, mapConcurrencyMax: 20, engine: { stepLimit: 1_000, leaseMs: 5_000 } });
    w.publish(leaf(), 'leaf', PERSONAL_SCOPE, 'leaf');
    const wrote = { varsBytes: 0, varsCommits: 0 };
    let parent = '';
    const commit = w.runs.commit.bind(w.runs);
    w.runs.commit = (runId, c) => { if (c.vars !== undefined && runId === parent) { wrote.varsBytes += JSON.stringify(c.vars).length; wrote.varsCommits += 1; } return commit(runId, c); };
    const id = await w.run(w.publish(mapOf('leaf', 'inputs.xs', { concurrency: 20 })), { xs: Array.from({ length: items }, (_, i) => `${i}:${'x'.repeat(4_000)}`) });
    parent = id;
    const t0 = Date.now();
    const done = await w.until(id, 'finished', 600_000);
    const out = (done.output as { results: { out: string }[] }).results;
    expect(out).toHaveLength(items);
    expect(out.map((r) => r.out)).toEqual(Array.from({ length: items }, (_, i) => `${i}:${'x'.repeat(4_000)}`));
    const a = await sizes(w);
    record('map', `${items} items of 4 KB, concurrency 20`, 'finished in order', { ms: Date.now() - t0, itemsPerSec: Math.round((items / (Date.now() - t0)) * 1000), dbMb: a.dbMb, runs: a.runs, events: a.events, heapMb: a.heapMb, parentVarsWrittenMb: mb(wrote.varsBytes), parentVarsWrites: wrote.varsCommits });
  });

  it('a list over ACC_WORKFLOW_MAP_MAX fails with the setting named', async () => {
    const w = await world({ mapMax: 50 });
    w.publish(leaf(), 'leaf', PERSONAL_SCOPE, 'leaf');
    const id = await w.run(w.publish(mapOf('leaf', 'inputs.xs')), { xs: Array.from({ length: 51 }, (_, i) => `i${i}`) });
    const s = await w.until(id, 'failed');
    expect(s.failure).toMatch(/at most 50 are allowed \(ACC_WORKFLOW_MAP_MAX\)/);
    record('map', 'list over the cap', 'failed with the setting named', { cap: 50, items: 51 });
  });

  it('a foreach over its cap fails with the setting named', async () => {
    const w = await world({ foreachMax: 20 });
    const def = flowDef([{ id: 'each', type: 'flow.foreach', config: { items: cel('inputs.xs'), item: 'cur' } }, set('b', 'cur2', 'state.cur')], [edge('start', 'each'), edge('each', 'b', 'body'), edge('b', 'each'), edge('each', 'end', 'done')], state('cur', 'cur2'));
    const id = await w.run(w.publish(def), { xs: Array.from({ length: 21 }, (_, i) => `i${i}`) });
    expect((await w.until(id, 'failed')).failure).toMatch(/ACC_WORKFLOW_FOREACH_MAX/);
  });
});

describe('long chains and the step ceiling', () => {
  for (const n of [200, 800].map((x) => scale(x, x))) {
    it(`a chain of ${n} steps finishes`, async () => {
      const w = await world({ engine: { stepLimit: 2_000, leaseMs: 5_000 } });
      const id = await w.run(w.publish(chain(n)));
      const t0 = Date.now();
      await w.until(id, 'finished', 300_000);
      const a = await sizes(w);
      record('long chain', `${n} data.set steps`, 'finished', { ms: Date.now() - t0, msPerStep: Math.round((Date.now() - t0) / n), events: a.events, steps: a.steps, dbMb: a.dbMb });
    });
  }

  it('a chain longer than ACC_WORKFLOW_STEP_LIMIT is stopped as runaway with the number named', async () => {
    const w = await world({ engine: { stepLimit: 100 } });
    const id = await w.run(w.publish(chain(150)));
    const s = await w.until(id, 'failed');
    expect(s.failure).toMatch(/took more than 100 steps/);
    record('long chain', '150 steps, ceiling 100', 'failed: runaway', {});
  });

  it('a loop with no exit is stopped by the step ceiling', async () => {
    const w = await world({ engine: { stepLimit: 50 } });
    const spin = flowDef([{ id: 'lp', type: 'flow.loop', config: { max: 100 } }, set('a', 'out', '1')], [edge('start', 'lp'), edge('lp', 'a', 'body'), edge('a', 'lp'), edge('lp', 'end', 'done')], state('out'));
    const id = await w.run(w.publish(spin));
    expect((await w.until(id, 'failed')).failure).toMatch(/runaway/);
    record('runaway', 'flow.loop max 100, ceiling 50', 'failed: runaway', {});
  });
});

describe('large state values', () => {
  for (const kb of [100, 1_000, 5_000]) {
    it(`a ${kb} KB value carried through 20 steps`, async () => {
      const w = await world({ engine: { stepLimit: 100, leaseMs: 5_000 } });
      const nodes = Array.from({ length: 20 }, (_, i) => set(`s${i}`, `v${i % 2}`, i === 0 ? 'inputs.big' : `state.v${(i - 1) % 2}`));
      const def = flowDef(nodes, [edge('start', 's0'), ...nodes.map((n, i) => edge(n.id, i + 1 < nodes.length ? `s${i + 1}` : 'end'))], state('v0', 'v1'));
      const id = await w.run(w.publish(def), { big: 'x'.repeat(kb * 1024) });
      const t0 = Date.now();
      await w.until(id, 'finished', 300_000);
      const a = await sizes(w);
      record('large state', `${kb} KB value x 20 steps`, 'finished', { ms: Date.now() - t0, dbMb: a.dbMb, heapMb: a.heapMb });
    });
  }
});

describe('many waiting runs', () => {
  it('holds waiting approvals and timers, sweeps them, then answers every approval at once', async () => {
    const n = scale(300, 300);
    const w = await world({ engine: { leaseMs: 5_000 } });
    const ask = flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'ok?' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]);
    const wait = flowDef([{ id: 'wt', type: 'flow.wait', config: { duration: { amount: 1, unit: 'hours' } } }], [edge('start', 'wt'), edge('wt', 'end')]);
    const a = w.publish(ask), t = w.publish(wait);
    const heap0 = heapMb();
    const t0 = Date.now();
    const askIds = await Promise.all(Array.from({ length: n }, () => w.run(a)));
    const waitIds = await Promise.all(Array.from({ length: n }, () => w.run(t)));
    await Promise.all([...askIds, ...waitIds].map((r) => w.until(r, 'waiting', 300_000)));
    const parkMs = Date.now() - t0;
    const s0 = Date.now();
    await w.service.sweep();
    const sweepMs = Date.now() - s0;
    const held = await sizes(w);
    const a0 = Date.now();
    await Promise.all(askIds.map(async (r) => { const open = (await w.state(r)).openInterrupts[0]; await w.service.answer(r, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER); }));
    await Promise.all(askIds.map((r) => w.until(r, 'finished', 300_000)));
    record('waiting runs', `${n} approvals + ${n} timers parked`, 'parked, swept, answered', { parkMs, sweepMs, answerAllMs: Date.now() - a0, heapGrowMb: Math.round(held.heapMb - heap0), dbMb: held.dbMb, interrupts: held.interrupts });
    expect((await w.state(waitIds[0])).status).toBe('waiting');
  });
});

describe('nesting', () => {
  it('a map inside a map inside a map runs every leaf once', async () => {
    const w = await world({ mapMax: 100, mapConcurrency: 5, mapConcurrencyMax: 10, maxDepth: 4, engine: { leaseMs: 5_000 } });
    w.publish(leaf(), 'leaf', PERSONAL_SCOPE, 'leaf');
    const mid = flowDef([{ id: 'fan', type: 'flow.map', config: { items: cel('inputs.item'), workflowId: 'leaf', output: 'results' } }], [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: {}, reducer: 'last' as const } });
    w.publish(mid, 'mid', PERSONAL_SCOPE, 'mid');
    const top = mapOf('mid', 'inputs.groups', { output: 'results' });
    const groups = Array.from({ length: 6 }, (_, g) => Array.from({ length: 6 }, (_, i) => `g${g}i${i}`));
    const t0 = Date.now();
    const id = await w.run(w.publish(top), { groups });
    const done = await w.until(id, 'finished', 300_000);
    const out = (done.output as { results: { results: { out: string }[] }[] }).results.map((g) => g.results.map((r) => r.out));
    expect(out).toEqual(groups);
    const a = await sizes(w);
    record('nesting', 'map in map in map: 6 x 6 leaves', 'finished, order kept', { ms: Date.now() - t0, runs: a.runs });
  });

  it('a workflow calling itself stops at ACC_WORKFLOW_SUBWORKFLOW_DEPTH with a clear error', async () => {
    const w = await world({ maxDepth: 3 });
    const self = flowDef([{ id: 'call', type: 'flow.subworkflow', config: { workflowId: 'self', output: 'r' } }], [edge('start', 'call'), edge('call', 'end')], state('r'));
    w.publish(self, 'self', PERSONAL_SCOPE, 'self');
    const id = await w.run('self');
    const s = await w.until(id, 'failed', 60_000);
    expect(s.failure).toMatch(/ACC_WORKFLOW_SUBWORKFLOW_DEPTH/);
    const a = await sizes(w);
    record('nesting', 'self-calling subworkflow, depth cap 3', 'failed at the cap with the setting named', { runs: a.runs });
  });

  it('a map whose items call the map workflow again is stopped by the depth cap, not by memory', async () => {
    const w = await world({ maxDepth: 3, mapMax: 10, mapConcurrency: 3 });
    const self = flowDef([{ id: 'fan', type: 'flow.map', config: { items: cel('[1, 2, 3]'), workflowId: 'rec', output: 'results' } }], [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: {}, reducer: 'last' as const } });
    w.publish(self, 'rec', PERSONAL_SCOPE, 'rec');
    const id = await w.run('rec');
    const s = await w.until(id, 'failed', 120_000);
    expect(s.failure).toMatch(/ACC_WORKFLOW_SUBWORKFLOW_DEPTH|deep/);
    const a = await sizes(w);
    expect(a.runs).toBeLessThan(200);
    record('nesting', 'recursive map, fan-out 3, depth cap 3', 'failed at the cap', { runs: a.runs });
  });
});
