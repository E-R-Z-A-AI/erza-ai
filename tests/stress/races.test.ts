import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { cel, dynamicWorld, edge, flowDef, model, set, state, type DynamicWorld } from '../support/dynamic-world.ts';
import { chain, counts, leaf, mapOf, record } from './kit.ts';

const OWNER = { id: 'owner', kind: 'person', instance: 'local' } as const;
const worlds: DynamicWorld[] = [];
const world = async (script?: Parameters<typeof dynamicWorld>[0], opts?: Parameters<typeof dynamicWorld>[1]) => { const w = await dynamicWorld(script, { engine: { leaseMs: 5_000 }, ...opts }); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const approval = (extra: WorkflowDefinition['nodes'] = [], after = 'end') => flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'go?' } }, ...extra], [edge('start', 'ask'), edge('ask', after, 'approved'), edge('ask', 'end', 'rejected'), ...(extra.length ? [edge(extra[0].id, 'end')] : [])]);
const terminalEvents = async (w: DynamicWorld, id: string) => (await w.events(id)).filter((e) => ['run-finished', 'run-failed', 'run-cancelled'].includes(e.kind));
const outcomes = async <T>(work: Promise<T>[]) => { const r = await Promise.allSettled(work); return { ok: r.filter((x) => x.status === 'fulfilled').length, refused: r.filter((x): x is PromiseRejectedResult => x.status === 'rejected').map((x) => (x.reason as { status?: number; message?: string })) }; };

describe('cancelling', () => {
  it('a storm of cancels on a waiting run ends it cancelled once, with nothing left open', async () => {
    const w = await world();
    const id = await w.run(w.publish(approval()));
    await w.until(id, 'waiting');
    const r = await outcomes(Array.from({ length: 40 }, () => w.service.cancel(id, PERSONAL_SCOPE, 'storm')));
    expect(r.refused.every((e) => e.status === 409)).toBe(true);
    expect((await w.state(id)).status).toBe('cancelled');
    expect(await terminalEvents(w, id)).toHaveLength(1);
    expect((await w.state(id)).openInterrupts).toEqual([]);
    await expect(w.service.cancel(id, PERSONAL_SCOPE, 'again')).rejects.toMatchObject({ status: 409 });
    record('races', '40 parallel cancels of a waiting run', 'cancelled once', { accepted: r.ok, refused409: r.refused.length });
  });

  it('cancelling right after the start never leaves a step running or a second terminal event', async () => {
    const w = await world(async () => { await new Promise((r) => setTimeout(r, 30)); return 'ok'; });
    const id = w.publish(flowDef([model('m1', 'a'), model('m2', 'b')], [edge('start', 'm1'), edge('m1', 'm2'), edge('m2', 'end')], state('a', 'b')));
    const ids = await Promise.all(Array.from({ length: 30 }, async () => { const r = await w.run(id); await Promise.allSettled([w.service.cancel(r, PERSONAL_SCOPE, 'now'), w.service.cancel(r, PERSONAL_SCOPE, 'now')]); return r; }));
    await w.service.sweep();
    await w.waitFor(async () => (await Promise.all(ids.map((r) => w.state(r)))).every((s) => ['cancelled', 'finished', 'failed'].includes(s.status)));
    await w.engine.idle();
    for (const r of ids) {
      expect((await terminalEvents(w, r)).length, r).toBe(1);
      expect((await w.runs.steps(r)).filter((s) => ['running', 'waiting'].includes(s.state)), r).toEqual([]);
    }
    record('races', '30 runs cancelled twice straight after start', 'one terminal event each, no running step', {});
  });

  it('cancelling from inside the step that is finishing ends the run finished or cancelled, never both', async () => {
    const seen = new Map<string, number>();
    const asked: Promise<unknown>[] = [];
    const ref: { w?: DynamicWorld } = {};
    const w = await world((req) => {
      const n = (seen.get(req.runId) ?? 0) + 1;
      seen.set(req.runId, n);
      if (n === 1 + (asked.length % 6)) asked.push(ref.w!.service.cancel(req.runId, PERSONAL_SCOPE, 'from the step').catch(() => {}));
      return 'ok';
    });
    ref.w = w;
    const ids = Array.from({ length: 6 }, (_, i) => `m${i}`);
    const id = w.publish(flowDef(ids.map((n) => model(n, `o${n}`)), [edge('start', ids[0]), ...ids.map((n, i) => edge(n, ids[i + 1] ?? 'end'))], state(...ids.map((n) => `o${n}`))));
    let finished = 0, cancelled = 0;
    const runs = await Promise.all(Array.from({ length: 24 }, () => w.run(id)));
    for (const r of runs) {
      const s = await w.waitFor(async () => { const x = await w.state(r); return ['finished', 'cancelled', 'failed'].includes(x.status) ? x : null; }, 120_000);
      if (s.status === 'finished') finished += 1; else if (s.status === 'cancelled') cancelled += 1; else throw new Error(`failed: ${s.failure}`);
      expect((await terminalEvents(w, r)).length).toBe(1);
      expect((await w.runs.steps(r)).filter((x) => ['running', 'waiting'].includes(x.state))).toEqual([]);
    }
    await Promise.all(asked);
    expect(cancelled + finished).toBe(24);
    record('races', '24 runs each cancelling itself from inside one of its 6 steps', 'each ended exactly once', { finished, cancelled });
  });

  it('cancelling a map cancels every child that is still going', async () => {
    const hold = new Promise<string>(() => {});
    const w = await world(() => hold, { mapMax: 30, mapConcurrency: 10, mapConcurrencyMax: 10 });
    w.publish(flowDef([model('m', 'o')], [edge('start', 'm'), edge('m', 'end')], state('o')), 'slow', PERSONAL_SCOPE, 'slow');
    const id = await w.run(w.publish(mapOf('slow', 'inputs.xs')), { xs: Array.from({ length: 30 }, (_, i) => i) });
    await w.waitFor(async () => (await counts(w)).runs >= 11);
    await w.service.cancel(id, PERSONAL_SCOPE, 'stop');
    const db = await w.runs.database();
    const open = await db.query<{ id: string }>("SELECT id FROM run WHERE state NOT IN ('finished','failed','cancelled')");
    expect(open).toEqual([]);
    record('races', 'cancel a map with 10 children running', 'every child cancelled', { children: (await counts(w)).runs - 1 });
  });
});

describe('answering and starting at the same time', () => {
  it('20 simultaneous answers to one approval are accepted once and the run goes on once', async () => {
    const posts: string[] = [];
    const w = await world(undefined, { http: async (req) => { posts.push(req.runId); return { status: 200, ok: true, headers: {}, body: 'ok' }; } });
    const send = { id: 'send', type: 'http.request', config: { method: 'POST', url: 'http://stub.invalid/x', body: 'x', output: 'r' } };
    const def = approval([send], 'send');
    def.state = { r: { schema: {}, reducer: 'last' } };
    const id = await w.run(w.publish(def));
    await w.until(id, 'waiting');
    const open = (await w.state(id)).openInterrupts[0];
    const r = await outcomes(Array.from({ length: 20 }, () => w.service.answer(id, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER)));
    expect(r.ok).toBe(1);
    expect(r.refused.every((e) => e.status === 409)).toBe(true);
    await w.until(id, 'finished');
    expect(posts).toEqual([id]);
    record('races', '20 parallel answers of one approval', 'one accepted, 19 refused 409, side effect once', {});
  });

  it('an approval answered while the run is cancelled does not revive it', async () => {
    const w = await world();
    const id = await w.run(w.publish(approval()));
    await w.until(id, 'waiting');
    const open = (await w.state(id)).openInterrupts[0];
    await Promise.allSettled([w.service.cancel(id, PERSONAL_SCOPE, 'x'), w.service.answer(id, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER)]);
    await w.engine.idle();
    expect((await w.state(id)).status).toBe('cancelled');
    expect(await terminalEvents(w, id)).toHaveLength(1);
  });

  it('50 parallel starts with one idempotency key make one run', async () => {
    const w = await world();
    const id = w.publish(chain(3));
    const ids = await Promise.all(Array.from({ length: 50 }, () => w.run(id, {}, { idempotencyKey: 'same-key' })));
    expect(new Set(ids).size).toBe(1);
    await w.until(ids[0], 'finished');
    expect((await counts(w)).runs).toBe(1);
    record('races', '50 parallel starts, one idempotency key', 'one run', {});
  });

  it('parallel starts with different keys all make a run, and a repeated key after the run finished still returns it', async () => {
    const w = await world();
    const id = w.publish(chain(2));
    const ids = await Promise.all(Array.from({ length: 30 }, (_, i) => w.run(id, {}, { idempotencyKey: `k${i % 10}` })));
    expect(new Set(ids).size).toBe(10);
    await w.until(ids[0], 'finished');
    expect(await w.run(id, {}, { idempotencyKey: 'k0' })).toBe(ids[0]);
  });
});

describe('publishing and deleting while runs are active', () => {
  it('a run keeps the version it started on after a new one is published', async () => {
    const w = await world();
    const v1 = approval([set('mark', 'out', '"v1"')], 'mark');
    v1.state = state('out');
    const v2 = flowDef([set('mark', 'out', '"v2"')], [edge('start', 'mark'), edge('mark', 'end')], state('out'));
    const wf = w.publish(v1, 'wf', PERSONAL_SCOPE, 'wf', 'ver-1');
    const old = await Promise.all(Array.from({ length: 10 }, () => w.run(wf)));
    await Promise.all(old.map((r) => w.until(r, 'waiting')));
    w.publish(v2, 'wf', PERSONAL_SCOPE, 'wf', 'ver-2');
    const fresh = await w.run('wf');
    expect((await w.until(fresh, 'finished')).values).toEqual({ out: 'v2' });
    for (const r of old) { const open = (await w.state(r)).openInterrupts[0]; await w.service.answer(r, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER); }
    for (const r of old) expect((await w.until(r, 'finished')).values).toEqual({ out: 'v1' });
    await w.kill();
    expect((await w.state(old[0])).versionId).toBe('ver-1');
    record('races', 'publish v2 while 10 runs wait on v1', 'old runs finish on v1, new runs use v2', {});
  });

  it('deleting a workflow with active runs is refused until they are cancelled, then removes every row', async () => {
    const app = makeApp();
    try {
      const wait = flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'go?' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]);
      const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Delete me' } })).body;
      const id = made.workflow.id;
      await app.json(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: wait } });
      expect((await app.json(`/api/workflows/${id}/publish`, { method: 'POST' })).status).toBe(200);
      const runIds = await Promise.all(Array.from({ length: 8 }, async () => (await app.json<{ runId: string }>(`/api/workflows/${id}/runs`, { method: 'POST', body: {} })).body.runId));
      await waitFor(async () => (await Promise.all(runIds.map((r) => app.json<{ run: { status: string } }>(`/api/workflow-runs/${r}`)))).every((x) => x.body.run.status === 'waiting'), 60_000);
      const attempts = await Promise.all(Array.from({ length: 5 }, () => app.json(`/api/workflows/${id}`, { method: 'DELETE' })));
      expect(attempts.map((a) => a.status)).toEqual([409, 409, 409, 409, 409]);
      await Promise.all(runIds.map((r) => app.json(`/api/workflow-runs/${r}/cancel`, { method: 'POST', body: { reason: 'cleanup' } })));
      const gone = await Promise.all([app.json(`/api/workflows/${id}`, { method: 'DELETE' }), app.json(`/api/workflows/${id}`, { method: 'DELETE' })]);
      expect(gone.map((g) => g.status).sort()).toEqual([200, 404]);
      const db = await app.services.workflowRuns.runs.database();
      expect(await db.query('SELECT id FROM run WHERE workflow_id = $1', [id])).toEqual([]);
      record('races', 'delete a workflow with 8 waiting runs, then twice at once after cancelling', '409 while active; one 200 and one 404 after', {});
    } finally { await app.services.databases.close(); }
  });
});

void leaf; void cel;
