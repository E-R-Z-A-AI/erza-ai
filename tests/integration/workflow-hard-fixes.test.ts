import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowResponse } from '../../contracts/workflows.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { cleanText, jsonText } from '../../server/src/shared/infrastructure/database/index.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { makeApp } from '../support/app.ts';
import { dynamicWorld, edge, flowDef, model, set, state, type DynamicWorld } from '../support/dynamic-world.ts';

const lang = celLanguage(2_000);
const worlds: DynamicWorld[] = [];
const world = async (script?: Parameters<typeof dynamicWorld>[0], opts?: Parameters<typeof dynamicWorld>[1]) => { const w = await dynamicWorld(script, opts); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const chainOf = (n: number, closeBack = false) => flowDef(
  Array.from({ length: n }, (_, i) => set(`s${i}`, 'x', `${i}`)),
  [edge('start', 's0'), ...Array.from({ length: n }, (_, i) => edge(`s${i}`, i + 1 < n ? `s${i + 1}` : 'end')), ...(closeBack ? [edge(`s${n - 1}`, 's0')] : [])], state('x'));

describe('text a database column cannot hold', () => {
  it('a NUL character and a lone surrogate become U+FFFD in text and in JSON keys', () => {
    expect(cleanText('a\u0000b\ud800c')).toBe('a\ufffdb\ufffdc');
    expect(cleanText('مرحبا 👩‍👩‍👧')).toBe('مرحبا 👩‍👩‍👧');
    expect(JSON.parse(jsonText({ ['k\u0000']: ['x\u0000', { y: '\udc00' }] }))).toEqual({ 'k\ufffd': ['x\ufffd', { y: '\ufffd' }] });
    expect(jsonText(undefined)).toBe('null');
  });

  it('a run started with such text finishes instead of failing inside the database', async () => {
    const w = await world();
    const id = w.publish(flowDef([set('a', 'x', 'inputs.v')], [edge('start', 'a'), edge('a', 'end')], state('x')));
    for (const v of ['a\u0000b', 'a\ud800b']) {
      const run = await w.run(id, { v });
      expect((await w.until(run, 'finished')).values).toEqual({ x: 'a\ufffdb' });
    }
  });
});

describe('input nested past what can be processed', () => {
  it('fails the run with a sentence, not a stack message', async () => {
    const w = await world();
    const id = w.publish(flowDef([set('a', 'x', 'inputs.v')], [edge('start', 'a'), edge('a', 'end')], state('x')));
    let deep: unknown = 'end';
    for (let i = 0; i < 20_000; i++) deep = { n: deep };
    const run = await w.run(id, { v: deep }).catch((e: Error) => e.message);
    if (!/^[0-9a-f-]{36}$/.test(run)) return expect(run).toMatch(/nested too deeply/);
    expect((await w.until(run, 'failed')).failure).toMatch(/nested too deeply/);
  });
});

describe('state a run may hold', () => {
  it('a step that writes more than ACC_WORKFLOW_STATE_MAX_BYTES fails the run naming the setting, and small runs go on', async () => {
    const w = await world(undefined, { stateMaxBytes: 1_000_000 });
    const id = w.publish(flowDef([set('a', 'x', 'inputs.v')], [edge('start', 'a'), edge('a', 'end')], state('x')));
    const big = await w.run(id, { v: 'x'.repeat(1_500_000) });
    expect((await w.until(big, 'failed')).failure).toMatch(/ACC_WORKFLOW_STATE_MAX_BYTES/);
    expect((await w.until(await w.run(id, { v: 'small' }), 'finished')).values).toEqual({ x: 'small' });
  });
});

describe('very large definitions and expressions', () => {
  it('a chain of 6,000 nodes validates without overflowing the stack, and a cycle at its far end is still found', () => {
    expect(validateWorkflow(chainOf(6_000), lang).issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(validateWorkflow(chainOf(6_000, true), lang).issues.some((i) => /cycle/.test(i.message))).toBe(true);
  });

  it('an expression nested far too deep is refused with a sentence, not a stack message', () => {
    const r = lang.compile(`${'('.repeat(990)}1${')'.repeat(990)}`);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('A condition is nested too deeply.');
  });
});

describe('deleting a workflow twice at once', () => {
  it('answers 200 once and 404 for the other', async () => {
    const app = makeApp();
    try {
      const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Twice' } })).body;
      const gone = await Promise.all([app.json(`/api/workflows/${made.workflow.id}`, { method: 'DELETE' }), app.json(`/api/workflows/${made.workflow.id}`, { method: 'DELETE' })]);
      expect(gone.map((g) => [g.status, g.status === 200 ? '' : JSON.stringify(g.body)]).sort()).toEqual([[200, ''], [404, expect.anything()]]);
    } finally { await app.services.databases.close(); }
  });
});

describe('a retry backoff', () => {
  const retrying = (backoffMs: number) => flowDef([{ ...model('m', 'out'), retry: { max: 1, backoffMs, onlyIdempotent: true } }], [edge('start', 'm'), edge('m', 'end')], state('out'));

  it('ends at once when the run is cancelled, instead of holding the engine for the whole wait', async () => {
    const w = await world(() => { throw new Error('busy'); });
    const id = await w.run(w.publish(retrying(5_000)));
    await w.waitFor(async () => (await w.runs.steps(id)).some((x) => x.state === 'failed'));
    const t0 = Date.now();
    await w.service.cancel(id, PERSONAL_SCOPE, 'stop');
    await w.engine.idle();
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it('is held to the step timeout, so a huge value does not overflow the timer into no wait at all', async () => {
    const stamps: number[] = [];
    const w = await world(() => { stamps.push(Date.now()); if (stamps.length < 2) throw new Error('busy'); return 'ok'; }, { engine: { stepTimeoutMs: 600 } });
    await w.until(await w.run(w.publish(retrying(4_000_000_000))), 'finished');
    expect(stamps[1] - stamps[0]).toBeGreaterThanOrEqual(550);
  });
});

describe('the event loop while a run goes on', () => {
  it('keeps serving timers and requests between the statements of a long run instead of waiting for it to park', async () => {
    const w = await world(undefined, { engine: { stepLimit: 2_000, leaseMs: 5_000 } });
    await w.until(await w.run(w.publish(chainOf(2))), 'finished');
    const id = await w.run(w.publish(chainOf(600)));
    let worst = 0, last = Date.now(), ticks = 0;
    const timer = setInterval(() => { const now = Date.now(); worst = Math.max(worst, now - last); last = now; ticks += 1; }, 10);
    await w.until(id, 'finished', 60_000);
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(20);
    expect(worst).toBeLessThan(400);
  });
});

describe('the run tables on a large history', () => {
  it('has the indexes the run lists, the due sweep and the route replay read through, and the Inbox query leaves system waits to SQL', async () => {
    const w = await world();
    const wait = w.publish(flowDef([{ id: 'wt', type: 'flow.wait', config: { duration: { amount: 1, unit: 'hours' } } }], [edge('start', 'wt'), edge('wt', 'end')]));
    const ask = w.publish(flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'go?' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]));
    const parked = [await w.run(wait), await w.run(ask)];
    await Promise.all(parked.map((r) => w.until(r, 'waiting')));
    const db = await w.runs.database();
    const names = (await db.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE tablename IN ('run', 'run_step', 'run_event', 'run_interrupt')")).map((r) => r.indexname);
    for (const name of ['run_by_scope_started', 'run_by_workflow_started', 'run_step_started', 'run_interrupt_by_run', 'run_interrupt_due', 'run_event_route']) expect(names).toContain(name);
    expect((await w.runs.openIn(PERSONAL_SCOPE)).map((i) => i.nodeId)).toEqual(['ask']);
    expect((await w.runs.list(PERSONAL_SCOPE, 10)).map((r) => r.id).sort()).toEqual([...parked].sort());
  });
});

describe('an answer that arrives while a dead process still holds the run lease', () => {
  it('continues the run when the lease runs out instead of leaving it waiting', async () => {
    const w = await world();
    const def = flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'go?' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]);
    const id = await w.run(w.publish(def));
    await w.until(id, 'waiting');
    const open = (await w.state(id)).openInterrupts[0];
    await w.engine.idle();
    const db = await w.runs.database();
    await db.run("UPDATE run SET lease_owner = 'dead-process', lease_until = $2 WHERE id = $1", [id, Date.now() + 500]);
    await w.service.answer(id, PERSONAL_SCOPE, open.id, 'approve', undefined, { id: 'owner', kind: 'person', instance: 'local' });
    await w.until(id, 'finished', 10_000);
  });
});

describe('a run that parks', () => {
  it('shows waiting in the same commit that opens its approval, so a reader never sees an open approval on a running run', async () => {
    const w = await world();
    const def = flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'go?' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]);
    const id = w.publish(def);
    const runs = await Promise.all(Array.from({ length: 40 }, () => w.run(id)));
    const seen: string[] = [];
    const left = new Set(runs);
    while (left.size) {
      for (const r of [...left]) {
        const open = await w.runs.interruptsOf(r, 'open');
        const status = (await w.runs.get(r))!.status;
        if (open.length) { seen.push(status); left.delete(r); }
      }
    }
    expect(seen.filter((x) => x !== 'waiting')).toEqual([]);
  });
});

describe('an approval answered just before the process stopped', () => {
  it('is taken up by the next sweep instead of leaving the run waiting for ever', async () => {
    const w = await world();
    const def = flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'go?' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]);
    const id = await w.run(w.publish(def));
    await w.until(id, 'waiting');
    const open = (await w.state(id)).openInterrupts[0];
    await w.engine.idle();
    expect(await w.runs.claimInterrupt(open.id, { interruptId: open.id, kind: 'approve', by: 'person:owner' })).toBe(true);
    await w.runs.settleInterrupt(open.id, 'answered');
    expect((await w.state(id)).status).toBe('waiting');
    await w.kill();
    await w.service.sweep();
    await w.until(id, 'finished', 10_000);
  });
});
