import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { cel, dynamicWorld, edge, flowDef, model, set, state, type DynamicWorld } from '../support/dynamic-world.ts';
import { record } from './kit.ts';

const worlds: DynamicWorld[] = [];
const world = async (script?: Parameters<typeof dynamicWorld>[0], opts?: Parameters<typeof dynamicWorld>[1]) => { const w = await dynamicWorld(script, { engine: { leaseMs: 5_000 }, ...opts }); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const one = (node: Record<string, unknown>, st: string[] = ['out']) => flowDef([node as never], [edge('start', node.id as string), edge(node.id as string, 'end')], state(...st));
const post = (more: Record<string, unknown> = {}) => ({ id: 'p', type: 'http.request', config: { method: 'POST', url: 'http://stub.invalid/x', body: 'x', output: 'out' }, ...more });
const failing = (calls: number[]) => async () => ({ status: 500, ok: false, headers: {}, body: calls.push(Date.now()) });

describe('step timeouts', () => {
  it('a step past its own timeout fails with the limit named, and its call is told to stop', async () => {
    let aborted = false;
    const w = await world((req) => new Promise<string>((_, reject) => req.signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); })));
    const t0 = Date.now();
    const id = await w.run(w.publish(one({ ...model('m', 'out'), timeoutMs: 300 })));
    const s = await w.until(id, 'failed', 20_000);
    expect(s.failure).toMatch(/Took longer than 300 ms.*ACC_WORKFLOW_STEP_TIMEOUT_MS/);
    expect(aborted).toBe(true);
    record('timeouts', 'model step with a 300 ms timeout and a hanging provider', 'failed naming the limit, request aborted', { ms: Date.now() - t0 });
  });

  it('the global step timeout applies to a step with none of its own', async () => {
    const w = await world(() => new Promise<string>(() => {}), { engine: { stepTimeoutMs: 400 } });
    const id = await w.run(w.publish(one(model('m', 'out'))));
    expect((await w.until(id, 'failed', 20_000)).failure).toMatch(/Took longer than 400 ms/);
  });
});

describe('retry and backoff', () => {
  it('waits at least the backoff between attempts, records each attempt, and finishes on the third', async () => {
    const stamps: number[] = [];
    const w = await world(() => { stamps.push(Date.now()); if (stamps.length < 3) throw new Error('busy'); return 'ok'; });
    const id = await w.run(w.publish(one({ ...model('m', 'out'), retry: { max: 3, backoffMs: 250, onlyIdempotent: true } })));
    await w.until(id, 'finished', 30_000);
    expect(stamps).toHaveLength(3);
    expect(stamps[1] - stamps[0]).toBeGreaterThanOrEqual(240);
    expect(stamps[2] - stamps[1]).toBeGreaterThanOrEqual(240);
    expect((await w.runs.steps(id)).filter((r) => r.nodeId === 'm').map((r) => [r.attempt, r.state])).toEqual([[1, 'failed'], [2, 'failed'], [3, 'done']]);
    record('retry', 'two failures then success, backoff 250 ms', 'attempts 1,2 failed, 3 done, gaps >= 240 ms', { gap1: stamps[1] - stamps[0], gap2: stamps[2] - stamps[1] });
  });

  it('gives up after max retries with the last error, one attempt row each', async () => {
    let calls = 0;
    const w = await world(() => { calls += 1; throw new Error('provider down'); });
    const id = await w.run(w.publish(one({ ...model('m', 'out'), retry: { max: 2, backoffMs: 10, onlyIdempotent: true } })));
    expect((await w.until(id, 'failed')).failure).toBe('m: provider down');
    expect(calls).toBe(3);
  });

  it('never repeats a side-effecting step that asked for idempotent retries only, and repeats one that allowed it', async () => {
    const posts: number[] = [], gets: number[] = [], loose: number[] = [];
    const w = await world(undefined, { http: async (req) => failing(req.method === 'GET' ? gets : req.nodeId === 'loose' ? loose : posts)() });
    const strict = await w.run(w.publish(one(post({ retry: { max: 2, backoffMs: 5, onlyIdempotent: true } }))));
    const read = await w.run(w.publish(one({ ...post({ retry: { max: 2, backoffMs: 5, onlyIdempotent: true } }), config: { method: 'GET', url: 'http://stub.invalid/x', output: 'out' } })));
    const allowed = await w.run(w.publish(one({ ...post({ retry: { max: 2, backoffMs: 5, onlyIdempotent: false } }), id: 'loose' })));
    for (const id of [strict, read, allowed]) await w.until(id, 'failed');
    expect([posts.length, gets.length, loose.length]).toEqual([1, 3, 3]);
    record('retry', 'POST retried with onlyIdempotent true / GET same / POST with false', 'POST once, GET 3 times, loose POST 3 times', { posts: posts.length, gets: gets.length, loose: loose.length });
  });

  it('a cancel during a long backoff ends the run now and frees the engine now, not after the wait', async () => {
    const w = await world(() => { throw new Error('busy'); });
    const id = await w.run(w.publish(one({ ...model('m', 'out'), retry: { max: 2, backoffMs: 4_000, onlyIdempotent: true } })));
    await w.waitFor(async () => (await w.runs.steps(id)).some((s) => s.state === 'failed'));
    const t0 = Date.now();
    await w.service.cancel(id, PERSONAL_SCOPE, 'stop');
    await w.engine.idle();
    const idleMs = Date.now() - t0;
    expect((await w.state(id)).status).toBe('cancelled');
    record('retry', 'cancel during a 4 s backoff', 'cancelled; engine idle after', { idleAfterMs: idleMs });
    expect(idleMs).toBeLessThan(1_500);
  });

  it('an absurd backoff is held to the step timeout instead of overflowing the timer', async () => {
    const stamps: number[] = [];
    const w = await world(() => { stamps.push(Date.now()); if (stamps.length < 2) throw new Error('busy'); return 'ok'; }, { engine: { stepTimeoutMs: 600 } });
    const id = await w.run(w.publish(one({ ...model('m', 'out'), retry: { max: 1, backoffMs: 4_000_000_000, onlyIdempotent: true } })));
    await w.until(id, 'finished', 20_000);
    expect(stamps[1] - stamps[0]).toBeGreaterThanOrEqual(550);
    expect(stamps[1] - stamps[0]).toBeLessThan(5_000);
  });
});

describe('runaway loops stop with a reason', () => {
  it('a repeat-until whose condition never holds fails naming its rounds; onMax done carries on', async () => {
    const w = await world();
    const body = (onMax: string) => flowDef([{ id: 'u', type: 'flow.until', config: { condition: cel('false'), max: 7, onMax } }, set('b', 'out', 'state.out == null ? 1 : state.out + 1')], [edge('start', 'u'), edge('u', 'b', 'body'), edge('b', 'u', 'next', 'again'), edge('u', 'end', 'done')], { out: { schema: {}, reducer: 'last' } });
    const failed = await w.until(await w.run(w.publish(body('fail'))), 'failed');
    expect(failed.failure).toMatch(/did not hold after 7 rounds/);
    const done = await w.until(await w.run(w.publish(body('done'))), 'finished');
    expect(done.values).toEqual({ out: 7 });
    record('runaway', 'flow.until false forever, max 7', 'failed naming 7 rounds; onMax done finishes with 7 bodies', {});
  });

  it('two loops nested past the step ceiling stop as runaway, with the ceiling in the reason', async () => {
    const w = await world(undefined, { engine: { stepLimit: 120 } });
    const def = flowDef([{ id: 'o', type: 'flow.loop', config: { max: 50 } }, { id: 'i', type: 'flow.loop', config: { max: 50 } }, set('b', 'out', '1')],
      [edge('start', 'o'), edge('o', 'i', 'body'), edge('i', 'b', 'body'), edge('b', 'i', 'next', 'again'), edge('i', 'o', 'done'), edge('o', 'end', 'done')], state('out'));
    expect((await w.until(await w.run(w.publish(def)), 'failed')).failure).toMatch(/more than 120 steps.*runaway/);
  });
});

describe('model steps with stub providers', () => {
  it('a failing model call routes down the error port or carries on, as the step says', async () => {
    const w = await world(() => { throw new Error('rate limited'); });
    const routed = flowDef([{ ...model('m', 'out'), onError: { route: 'oops' } }, set('fallback', 'out', '"fallback"')], [edge('start', 'm'), edge('m', 'end'), edge('m', 'fallback', 'oops'), edge('fallback', 'end')], state('out'));
    expect((await w.until(await w.run(w.publish(routed)), 'finished')).values).toEqual({ out: 'fallback' });
    const cont = flowDef([{ ...model('m', 'out'), onError: 'continue' }], [edge('start', 'm'), edge('m', 'end')], state('out'));
    expect((await w.until(await w.run(w.publish(cont)), 'finished')).values).toEqual({ out: null });
  });

  it('a router given garbage, prose, a wrong case or a half JSON takes the default and says why', async () => {
    const replies = ['', 'I think refund', '{"case": "nonsense"}', '{"case": "refu', 'refund'];
    let i = 0;
    const w = await world(() => replies[i++]);
    const def = flowDef([{ id: 'r', type: 'flow.ai_router', config: { profileId: 'p', cases: [{ name: 'refund', description: 'wants money back' }], reason: 'why' } }, set('d', 'out', '"default"'), set('f', 'out', '"refund"')],
      [edge('start', 'r'), edge('r', 'd', 'default'), edge('r', 'f', 'refund'), edge('d', 'end'), edge('f', 'end')], state('out', 'why'));
    const id = w.publish(def);
    const outs: unknown[] = [];
    for (let k = 0; k < replies.length; k++) outs.push((await w.until(await w.run(id), 'finished')).values.out);
    expect(outs).toEqual(['default', 'default', 'default', 'default', 'refund']);
  });

  it('a very slow provider holds one step, not the engine: other runs finish meanwhile', async () => {
    let slow = true;
    const w = await world(async (req) => { if (slow && req.nodeId === 'slow') await new Promise((r) => setTimeout(r, 3_000)); return 'ok'; });
    const stuck = await w.run(w.publish(one(model('slow', 'out'))));
    const t0 = Date.now();
    const quick = await Promise.all(Array.from({ length: 20 }, async () => w.until(await w.run(w.publish(one(model('fast', 'out')))), 'finished')));
    const elapsed = Date.now() - t0;
    expect(quick).toHaveLength(20);
    expect(elapsed).toBeLessThan(2_500);
    slow = false;
    await w.until(stuck, 'finished', 20_000);
    record('model', '1 provider call taking 3 s, 20 other runs meanwhile', 'the 20 finished first', { twentyFinishedMs: elapsed });
  });

  it('sums the price of every priced step into the run, counting a failed attempt as free', async () => {
    let n = 0;
    const w = await world(() => { n += 1; if (n === 2) throw new Error('once'); return 'ok'; });
    const def = flowDef([model('a', 'x'), { ...model('b', 'y'), retry: { max: 1, backoffMs: 1, onlyIdempotent: true } }, model('c', 'z')], [edge('start', 'a'), edge('a', 'b'), edge('b', 'c'), edge('c', 'end')], state('x', 'y', 'z'));
    const done = await w.until(await w.run(w.publish(def)), 'finished');
    expect(done.costUsd).toBeCloseTo(0.03, 10);
    expect(done.steps.filter((s) => s.state === 'failed').map((s) => s.costUsd)).toEqual([0]);
    record('model', '3 priced steps, one failed attempt', 'run cost 0.03, failed attempt 0', { costUsd: done.costUsd ?? 0 });
  });
});
