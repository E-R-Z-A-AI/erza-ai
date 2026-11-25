import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { Driver } from '../../server/src/features/workflows/engine/driver.ts';
import { RUN_MIGRATIONS } from '../../server/src/features/workflows/engine/migrations.ts';
import { runTrace, traceStepPage, type TraceDeps } from '../../server/src/features/workflows/engine/trace.ts';
import { UNKNOWN_SPEND } from '../../server/src/features/workflows/engine/run-store.ts';
import { DatabaseProviders, migrate } from '../../server/src/shared/infrastructure/database/index.ts';
import { makeApp } from '../support/app.ts';
import { cel, dynamicWorld, edge, flowDef, model, set, state, type DynamicWorld } from '../support/dynamic-world.ts';
import { tempDir } from '../support/fixture.ts';

const OWNER = { id: 'owner', kind: 'person', instance: 'local' } as const;
const worlds: DynamicWorld[] = [];
const world = async (script?: Parameters<typeof dynamicWorld>[0], opts?: Parameters<typeof dynamicWorld>[1]) => { const w = await dynamicWorld(script, { engine: { leaseMs: 500, stepLimit: 500 }, ...opts }); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const monthStart = () => `${new Date().toISOString().slice(0, 7)}-01T00:00:00.000Z`;
const approval = () => flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'go?' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]);
const looping = (rounds: number) => flowDef([{ id: 'lp', type: 'flow.loop', config: { max: rounds } }, model('m', 'out')], [edge('start', 'lp'), edge('lp', 'm', 'body'), edge('m', 'lp', 'next', 'again'), edge('lp', 'end', 'done')], state('out'));

describe('the month spend counter', () => {
  it('gives the same total as summing every step, through retries, failures and reruns of a step', async () => {
    let n = 0;
    const w = await world(() => { n += 1; if (n % 7 === 0) throw new Error('busy'); return 'ok'; });
    const retrying = flowDef([{ ...model('m', 'out'), retry: { max: 2, backoffMs: 1, onlyIdempotent: true } }, model('m2', 'o2')], [edge('start', 'm'), edge('m', 'm2'), edge('m2', 'end')], state('out', 'o2'));
    const ids = await Promise.all(Array.from({ length: 12 }, () => w.run(w.publish(retrying))));
    for (const id of ids) await w.waitFor(async () => ['finished', 'failed'].includes((await w.state(id)).status));
    const db = await w.runs.database();
    const summed = Number((await db.query<{ t: number }>('SELECT COALESCE(SUM(cost_usd), 0) AS t FROM run_step'))[0].t);
    expect(summed).toBeGreaterThan(0.1);
    expect(await w.runs.monthSpend(PERSONAL_SCOPE, monthStart())).toBeCloseTo(summed, 9);
    expect(await w.runs.monthSpend(PERSONAL_SCOPE, '2000-01-01T00:00:00.000Z')).toBeCloseTo(summed, 9);
    expect(await w.runs.monthSpend(PERSONAL_SCOPE, new Date(Date.now() - 3_600_000).toISOString())).toBeCloseTo(summed, 9);
    expect(await w.runs.monthSpend({ kind: 'personal', id: 'someone-else' }, monthStart())).toBe(0);
  });

  it('is rebuilt from the steps when the table is first created over an existing history', async () => {
    const databases = new DatabaseProviders({ dataDir: tempDir('spend-rebuild'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    try {
      const db = await databases.store('structured');
      await migrate(db, 'workflow-runs', RUN_MIGRATIONS.filter((m) => m.id < '007'));
      const month = new Date().toISOString().slice(0, 7);
      await db.run("INSERT INTO run (id, workflow_id, version_id, adapter, scope_kind, scope_id, run_as, state, input, vars, started_at) VALUES ('r1', 'w', 'v', 'own', 'personal', 'owner', 'owner', 'finished', '{}', '{}', $1)", [`${month}-02T00:00:00.000Z`]);
      for (const [v, c] of [[1, 0.25], [2, 0.5], [3, null]] as const) await db.run("INSERT INTO run_step (run_id, visit, attempt, node_id, state, started_at, cost_usd) VALUES ('r1', $1, 1, 'n', 'done', $2, $3)", [v, `${month}-02T00:00:00.000Z`, c]);
      await migrate(db, 'workflow-runs', RUN_MIGRATIONS);
      expect(Number((await db.query<{ usd: number }>("SELECT usd FROM run_spend_month WHERE month = $1", [month]))[0].usd)).toBeCloseTo(0.75, 9);
    } finally { await databases.close(); }
  });
});

describe('the Inbox read', () => {
  it('pages open approvals oldest first with a cursor, and leaves system waits out', async () => {
    const w = await world();
    const wait = w.publish(flowDef([{ id: 'wt', type: 'flow.wait', config: { duration: { amount: 1, unit: 'hours' } } }], [edge('start', 'wt'), edge('wt', 'end')]));
    const ask = w.publish(approval());
    const runs: string[] = [];
    for (let i = 0; i < 5; i++) runs.push(await w.run(ask));
    await w.run(wait);
    for (const r of runs) await w.until(r, 'waiting');
    const one = await w.runs.openIn(PERSONAL_SCOPE, { limit: 2 });
    const two = await w.runs.openIn(PERSONAL_SCOPE, { limit: 2, after: { createdAt: one[1].createdAt, id: one[1].id } });
    const three = await w.runs.openIn(PERSONAL_SCOPE, { limit: 2, after: { createdAt: two[1].createdAt, id: two[1].id } });
    expect([one.length, two.length, three.length]).toEqual([2, 2, 1]);
    expect(new Set([...one, ...two, ...three].map((i) => i.id)).size).toBe(5);
    expect((await w.runs.openIn(PERSONAL_SCOPE)).map((i) => i.id)).toEqual([...one, ...two, ...three].map((i) => i.id));
  });

  it('is served a page at a time by /api/workflow-approvals', async () => {
    const app = makeApp({ ACC_WORKFLOW_INBOX_PAGE: '2' });
    try {
      const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Ask' } })).body;
      await app.json(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: approval() } });
      expect((await app.json(`/api/workflows/${made.workflow.id}/publish`, { method: 'POST' })).status).toBe(200);
      const ids = await Promise.all(Array.from({ length: 5 }, async () => (await app.json<{ runId: string }>(`/api/workflows/${made.workflow.id}/runs`, { method: 'POST', body: {} })).body.runId));
      for (let i = 0; i < 600; i++) { const s = await Promise.all(ids.map((r) => app.json<{ run: { status: string } }>(`/api/workflow-runs/${r}`))); if (s.every((x) => x.body.run.status === 'waiting')) break; await new Promise((r) => setTimeout(r, 50)); }
      const seen: string[] = [];
      let after = '';
      for (let page = 0; page < 5; page++) {
        const r = (await app.json<{ approvals: { interruptId: string }[]; next: string | null }>(`/api/workflow-approvals${after ? `?after=${encodeURIComponent(after)}` : ''}`)).body;
        expect(r.approvals.length).toBeLessThanOrEqual(2);
        seen.push(...r.approvals.map((a) => a.interruptId));
        if (!r.next) break;
        after = r.next;
      }
      expect(new Set(seen).size).toBe(5);
      expect((await app.json('/api/workflow-approvals?after=nonsense')).status).toBe(400);
    } finally { await app.services.databases.close(); }
  });
});

describe('a long run read a page at a time', () => {
  it('lists the latest visits and the last step of every node in its state, with whole-run totals', async () => {
    const w = await world(undefined, { engine: { stateSteps: 6, stepLimit: 500, leaseMs: 500 } });
    const id = await w.run(w.publish(looping(40)));
    const done = await w.until(id, 'finished');
    const all = await w.runs.steps(id);
    expect(all.length).toBeGreaterThan(80);
    expect(done.stepsTotal).toBe(all.length);
    expect(done.steps.length).toBeLessThan(20);
    expect(new Set(done.steps.map((s) => s.nodeId))).toEqual(new Set(['start', 'lp', 'm', 'end']));
    expect(done.costUsd).toBeCloseTo(all.reduce((a, s) => a + (s.costUsd ?? 0), 0), 9);
  });

  it('shows the trace one page of steps at a time, totals the whole run, and hands out the rest', async () => {
    const w = await world();
    const id = await w.run(w.publish(looping(30)));
    await w.until(id, 'finished');
    const d: TraceDeps = { runs: w.runs, depth: 2, children: 5, stepsPage: 25, session: () => null };
    const trace = await runTrace(d, id);
    const all = await w.runs.traceSteps(id);
    expect(trace.steps).toHaveLength(25);
    expect(trace.stepsMore).toBe(true);
    expect(trace.totals.costUsd).toBeCloseTo(all.reduce((a, s) => a + (s.costUsd ?? 0), 0), 9);
    expect(trace.totals.ms).toBe(all.reduce((a, s) => a + (s.ms ?? 0), 0));
    const got = [...trace.steps];
    for (let more = true; more;) { const last = got.at(-1)!; const next = await traceStepPage(d, id, { visit: last.visit, attempt: last.attempt }); got.push(...next.steps); more = next.more; }
    expect(got.map((s) => `${s.visit}.${s.attempt}`)).toEqual(all.map((s) => `${s.visit}.${s.attempt}`));
  });
});

describe('a model call a crash repeats', () => {
  it('keeps the first call as a failed attempt whose cost is not known, and counts it unpriced', async () => {
    let calls = 0;
    const w = await world((req) => { calls += 1; return calls === 1 ? new Promise<string>(() => {}) : `again ${req.attempt}`; });
    const id = await w.run(w.publish(flowDef([model('m', 'out')], [edge('start', 'm'), edge('m', 'end')], state('out'))));
    await w.waitFor(async () => (await w.runs.steps(id)).some((s) => s.nodeId === 'm' && s.state === 'running'));
    await w.kill();
    await w.waitFor(async () => { await w.service.sweep(); return (await w.state(id)).status === 'finished'; }, 20_000);
    const rows = (await w.runs.steps(id)).filter((s) => s.nodeId === 'm');
    expect(rows.map((s) => [s.attempt, s.state])).toEqual([[1, 'failed'], [2, 'done']]);
    expect(rows[0].error).toContain(UNKNOWN_SPEND);
    expect(rows[0].costUsd).toBeNull();
    expect((await w.state(id)).unpricedSteps).toBe(1);
  });
});

describe('retention', () => {
  it('deletes only finished runs past the cutoff, never a waiting run or the child of one', async () => {
    const w = await world(undefined, { retention: { days: 30, batch: 100 } });
    const quick = w.publish(flowDef([set('a', 'x', '1')], [edge('start', 'a'), edge('a', 'end')], state('x')));
    const ask = w.publish(approval());
    const old = [await w.run(quick), await w.run(quick)];
    const fresh = await w.run(quick);
    const waiting = await w.run(ask);
    await Promise.all([...old, fresh].map((r) => w.until(r, 'finished')));
    await w.until(waiting, 'waiting');
    const child = await w.run(quick);
    await w.until(child, 'finished');
    const db = await w.runs.database();
    const longAgo = new Date(Date.now() - 90 * 86_400_000).toISOString();
    await db.run("UPDATE run SET finished_at = $2 WHERE id = ANY($1)", [[...old, child], longAgo]);
    await db.run("UPDATE run SET started_at = $2 WHERE id = $1", [waiting, longAgo]);
    await db.run("UPDATE run SET parent_run_id = $2 WHERE id = $1", [child, waiting]);
    await w.service.sweep();
    const left = (await w.runs.list(PERSONAL_SCOPE, 100)).map((r) => r.id);
    expect(left).not.toContain(old[0]);
    expect(left).not.toContain(old[1]);
    expect(left).toEqual(expect.arrayContaining([fresh, waiting, child]));
    expect(await w.runs.steps(old[0])).toEqual([]);
  });

  it('keeps every run when no retention is set', async () => {
    const w = await world();
    const id = await w.run(w.publish(flowDef([set('a', 'x', '1')], [edge('start', 'a'), edge('a', 'end')], state('x'))));
    await w.until(id, 'finished');
    await (await w.runs.database()).run('UPDATE run SET finished_at = $2 WHERE id = $1', [id, '2001-01-01T00:00:00.000Z']);
    await w.service.sweep();
    expect(await w.runs.get(id)).not.toBeNull();
  });
});

describe('the driver cap', () => {
  it('starts no more runs than the cap at once and still runs every one', async () => {
    let live = 0, peak = 0, done = 0;
    const runs = { claimLease: async () => true, releaseLease: async () => {}, get: async () => null, commit: async () => true } as never;
    const driver = new Driver({ runs, leaseMs: 10_000, maxDrivers: 3, more: async () => false, work: async () => { live += 1; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 30)); live -= 1; done += 1; } });
    for (let i = 0; i < 25; i++) driver.kick(`r${i}`);
    await driver.idle();
    expect(peak).toBe(3);
    expect(done).toBe(25);
  });
});

void cel; void (OWNER as unknown as WorkflowDefinition);
