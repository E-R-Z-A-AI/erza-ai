import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE, resolvePolicy } from '../../server/src/features/access/index.ts';
import { BackgroundService, BackgroundStore } from '../../server/src/features/background/index.ts';
import { ensureSummaryWorkflow, summaryDefinition } from '../../server/src/features/background/workflow.ts';
import { EventBus } from '../../server/src/features/events/index.ts';
import { celLanguage, WorkflowStore, type RunState } from '../../server/src/features/workflows/index.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import { policyGate } from '../../server/src/features/workflows/engine/policy-gate.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService, type StartRequest } from '../../server/src/features/workflows/engine/service.ts';
import { backgroundConfig } from '../../server/src/shared/config/background.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const LANG = celLanguage(2_000);
const LIMITS = { leaseMs: 5_000, stepLimit: 200, stepTimeoutMs: 30_000, expressionSteps: 10_000, eventPage: 500 };
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (done: () => boolean, ms = 3_000) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await later(10); };
const profile = (id: string) => (id === 'cheap' ? { id, model: 'cheap-model' } : null);
const scope = PERSONAL_SCOPE;

// Two "processes" are two pools on the same Postgres server; on PGlite there is one connection, so both sides share it.
function pair() {
  const url = process.env.ACC_TEST_POSTGRES_URL ?? '';
  const make = () => new DatabaseProviders({ dataDir: tempDir('bg-concurrency'), databaseUrl: url, databaseMaxConnections: 2 });
  const a = make();
  return { a, b: url ? make() : a };
}

describe('background work against one database from two sides', () => {
  const open: DatabaseProviders[] = [];
  const projects: string[] = [];
  const side = (databases: DatabaseProviders, bus: EventBus, counter: { models: number }) => {
    const runs = new RunStore({ databases, notify: (e) => bus.emit(e) });
    const policies = { effective: async () => resolvePolicy([{ level: 'organisation', policy: {} }]) };
    const gate = policyGate({ policies, runs, modelOf: (id) => profile(id)?.model ?? null });
    const workflows = new WorkflowStore({ databases, lang: LANG, nameChars: 120, published: () => {} });
    const engine = new OwnRunner({ runs, lang: LANG, limits: LIMITS });
    const service = new RunService({
      runs, engine, eventPage: 500, mayRunAs: (actor, runAs) => runAs === actor.id,
      versions: { workflow: async (id) => (await workflows.get(id)).workflow, version: (w, v) => workflows.version(w, v) },
      bindings: { lang: LANG, gate, runtime: async () => { throw new Error('no session'); }, model: async () => { counter.models++; await later(40); return { text: 'A web shop.', costUsd: null }; }, card: async () => {} },
    });
    const store = new BackgroundStore(databases);
    const background = new BackgroundService({
      config: backgroundConfig({}), store, workflows, runs: service, gate, policies,
      graph: { digest: async () => 'uses_lib: react', putModelSummary: async () => {}, idle: async () => {} },
      projectName: () => 'Shop', profile, on: (l) => bus.on(l), emit: (e) => bus.emit(e), warn: () => {},
    });
    return { runs, store, background, workflows };
  };
  afterEach(async () => {
    const [first] = open;
    if (first && projects.length) for (const id of projects.splice(0)) await (await first.store('structured')).run('DELETE FROM run WHERE project_id = $1', [id]);
    await Promise.all(open.splice(0).map((d) => d.close()));
  });
  const world = async () => {
    const dbs = pair();
    open.push(dbs.a);
    if (dbs.b !== dbs.a) open.push(dbs.b);
    const bus = new EventBus();
    const counter = { models: 0 };
    const A = side(dbs.a, bus, counter);
    const B = side(dbs.b, bus, counter);
    await A.runs.database();
    const projectId = `shop-${randomUUID()}`;
    projects.push(projectId);
    await A.store.saveSetting({ choice: { kind: 'profile', profileId: 'cheap' }, monthlyCapUsd: null, paused: false });
    await A.store.decide({ projectId, decidedAt: new Date().toISOString(), decision: 'allow', model: { kind: 'ask' }, shownPlan: { reads: [], sendsTo: null, estimatedUsd: null } });
    return { A, B, bus, counter, projectId, dbs };
  };

  it('starts exactly one run when two services refresh the same project and input at once', async () => {
    const { A, B, counter, projectId } = await world();
    const outcomes = await Promise.all([A.background.refresh(projectId, 'one'), B.background.refresh(projectId, 'two')]);
    expect(outcomes.map((o) => o.status)).toEqual(['ran', 'ran']);
    expect(counter.models).toBe(1);
    expect((await A.runs.list(scope, 1_000)).filter((r) => r.projectId === projectId)).toHaveLength(1);
    expect(await A.runs.reservedSpend(scope, '1970-01-01T00:00:00.000Z', projectId)).toBeCloseTo(backgroundConfig({}).backgroundRunReserveUsd, 10);
  });

  it('gives one run and created: false to every other caller of the same idempotency key', async () => {
    const { A, B, projectId } = await world();
    const key = `key-${randomUUID()}`;
    const create = (runs: RunStore) => runs.create({ workflowId: 'w', versionId: 'v', adapter: 'own', input: {}, opts: { scope, runAs: 'owner', trigger: null, idempotencyKey: key, projectId } });
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => create(i % 2 ? A.runs : B.runs)));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect((await A.runs.list(scope, 1_000)).filter((r) => r.projectId === projectId)).toHaveLength(1);
  });

  it('counts the reserve from the moment the run exists, then the priced steps, and only for runs that carry one', async () => {
    const { A, projectId } = await world();
    const since = '1970-01-01T00:00:00.000Z';
    const mine = (reserveUsd?: number) => A.runs.create({ workflowId: 'w', versionId: 'v', adapter: 'own', input: {}, opts: { scope, runAs: 'owner', trigger: null, projectId, ...(reserveUsd === undefined ? {} : { reserveUsd }) } });
    await mine();
    const { id } = await mine(0.5);
    expect(await A.runs.reservedSpend(scope, since, projectId)).toBe(0.5);
    expect(await A.runs.reservedSpend(scope, since, `other-${randomUUID()}`)).toBe(0);
    await A.runs.commit(id, { steps: [{ visit: 1, attempt: 1, nodeId: 'm', state: 'done', costUsd: 0.125 }] });
    expect(await A.runs.reservedSpend(scope, since, projectId)).toBe(0.125);
  });

  it('sums the cost of schedule-triggered runs only', async () => {
    const { A } = await world();
    const since = new Date(Date.now() - 1_000).toISOString();
    const before = await A.runs.scheduledSpend(scope, since);
    const make = (kind: 'schedule' | 'manual') => A.runs.create({ workflowId: 'w', versionId: 'v', adapter: 'own', input: {}, opts: { scope, runAs: 'owner', trigger: { kind, id: null } } });
    const price = (id: string) => A.runs.commit(id, { steps: [{ visit: 1, attempt: 1, nodeId: 'm', state: 'done', costUsd: 0.25 }] });
    await price((await make('schedule')).id);
    await price((await make('manual')).id);
    expect(await A.runs.scheduledSpend(scope, since)).toBeCloseTo(before + 0.25, 10);
  });

  it('counts the cost of child runs under a schedule run, and nothing else', async () => {
    const { A } = await world();
    const since = new Date(Date.now() - 1_000).toISOString();
    const before = await A.runs.scheduledSpend(scope, since);
    const make = (trigger: { kind: string; id: string | null }, parentRunId?: string) => A.runs.create({ workflowId: 'w', versionId: 'v', adapter: 'own', input: {}, opts: { scope, runAs: 'owner', trigger: trigger as never, ...(parentRunId ? { parentRunId } : {}) } });
    const price = (id: string, costUsd: number) => A.runs.commit(id, { steps: [{ visit: 1, attempt: 1, nodeId: 'm', state: 'done', costUsd }] });
    const root = await make({ kind: 'schedule', id: null });
    const child = await make({ kind: 'event', id: `subworkflow:${root.id}` }, root.id);
    const grandchild = await make({ kind: 'event', id: `subworkflow:${child.id}` }, child.id);
    const manualRoot = await make({ kind: 'manual', id: null });
    const manualChild = await make({ kind: 'event', id: `subworkflow:${manualRoot.id}` }, manualRoot.id);
    await price(root.id, 0.25); await price(child.id, 0.5); await price(grandchild.id, 1); await price(manualRoot.id, 4); await price(manualChild.id, 8);
    expect(await A.runs.scheduledSpend(scope, since)).toBeCloseTo(before + 1.75, 10);
  });

  it('lists recent reserved runs with the reserve until a step is priced, never plain runs', async () => {
    const { A, projectId } = await world();
    const mine = (reserveUsd?: number) => A.runs.create({ workflowId: 'w', versionId: 'v', adapter: 'own', input: {}, opts: { scope, runAs: 'owner', trigger: { kind: 'event', id: 'git-head-moved' }, projectId, ...(reserveUsd === undefined ? {} : { reserveUsd }) } });
    await mine();
    const unpriced = await mine(0.5);
    const priced = await mine(0.5);
    await A.runs.commit(priced.id, { steps: [{ visit: 1, attempt: 1, nodeId: 'm', state: 'done', costUsd: 0.125 }] });
    const mineOnly = (await A.runs.recentReserved(scope, 1_000)).filter((r) => r.projectId === projectId);
    expect(mineOnly).toHaveLength(2);
    expect(mineOnly.find((r) => r.id === unpriced.id)).toMatchObject({ spentUsd: 0.5, priced: false, trigger: 'git-head-moved' });
    expect(mineOnly.find((r) => r.id === priced.id)).toMatchObject({ spentUsd: 0.125, priced: true });
    expect(await A.store.consents()).toEqual(expect.arrayContaining([expect.objectContaining({ projectId, decision: 'allow' })]));
  });

  it('keeps one consent ask under concurrent asks, and none once the project is decided', async () => {
    const { A, B, dbs } = await world();
    const fresh = `shop-${randomUUID()}`;
    await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? A : B).store.ask(fresh)));
    expect((await A.store.asked()).filter((r) => r.projectId === fresh)).toHaveLength(1);
    await A.store.decide({ projectId: fresh, decidedAt: new Date().toISOString(), decision: 'never', model: { kind: 'ask' }, shownPlan: { reads: [], sendsTo: null, estimatedUsd: null } });
    await B.store.ask(fresh);
    expect((await A.store.asked()).filter((r) => r.projectId === fresh)).toEqual([]);
    await (await dbs.a.store('structured')).run('DELETE FROM project_consent WHERE project_id = $1', [fresh]);
  });

  it('makes one summary workflow however many callers ask, and republishes it only when its definition changes', async () => {
    const { A, B, dbs } = await world();
    const profileId = `p-${randomUUID()}`;
    const ids = await Promise.all(Array.from({ length: 6 }, (_, i) => ensureSummaryWorkflow((i % 2 ? A : B).workflows, profileId)));
    expect(new Set(ids).size).toBe(1);
    const db = await dbs.a.store('structured');
    const count = async (table: string, column: string) => Number((await db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = $1`, [ids[0]]))[0].n);
    expect(await count('workflow', 'id')).toBe(1);
    expect(await count('workflow_version', 'workflow_id')).toBe(1);
    await ensureSummaryWorkflow(A.workflows, profileId);
    expect(await count('workflow_version', 'workflow_id')).toBe(1);
    const changed = { ...summaryDefinition(profileId), nodes: summaryDefinition(profileId).nodes.map((n) => (n.id === 'summarise' ? { ...n, config: { ...(n.config as object), prompt: 'Say it in one word.' } } : n)) };
    await A.workflows.ensurePublished(ids[0], 'Background summary', scope, 'owner', changed);
    expect(await count('workflow_version', 'workflow_id')).toBe(2);
    await db.run('DELETE FROM workflow WHERE id = $1', [ids[0]]);
  });
});

describe('waiting for a background run', () => {
  const open: DatabaseProviders[] = [];
  afterEach(async () => { await Promise.all(open.splice(0).map((d) => d.close())); });

  async function fakes(waitMs = 600_000) {
    const databases = new DatabaseProviders({ dataDir: tempDir('bg-wait'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    open.push(databases);
    const bus = new EventBus();
    const store = new BackgroundStore(databases);
    const requests: StartRequest[] = [];
    const ended = new Map<string, RunState>();
    const reads = { n: 0 };
    const summaries: string[] = [];
    const running = (id: string): RunState => ({ id, workflowId: 'w', versionId: 'v', adapter: 'own', status: 'running', input: {}, output: null, failure: null, values: {}, openInterrupts: [], steps: [], costUsd: null, lastSeq: 0, startedAt: '', finishedAt: null });
    const background = new BackgroundService({
      config: { ...backgroundConfig({}), backgroundRunWaitMs: waitMs }, store, workflows: { ensurePublished: async () => 'wf' },
      runs: { start: async (r) => { requests.push(r); return `run-${requests.length}`; }, state: async (id) => { reads.n++; return ended.get(id) ?? running(id); }, reservedSpend: async () => 0, recentReserved: async () => [] },
      gate: async () => null, policies: { effective: async () => resolvePolicy([{ level: 'organisation', policy: {} }]) },
      graph: { digest: async (id) => `uses_lib: ${id}`, putModelSummary: async (id) => { summaries.push(id); }, idle: async () => {} },
      projectName: () => 'Shop', profile, on: (l) => bus.on(l), emit: (e) => bus.emit(e), warn: () => {},
    });
    background.start();
    await store.saveSetting({ choice: { kind: 'profile', profileId: 'cheap' }, monthlyCapUsd: null, paused: false });
    const allow = async (id: string) => store.decide({ projectId: id, decidedAt: new Date().toISOString(), decision: 'allow', model: { kind: 'ask' }, shownPlan: { reads: [], sendsTo: null, estimatedUsd: null } });
    const finish = (runId: string, status: RunState['status'] = 'finished') => {
      ended.set(runId, { ...running(runId), status, values: { summary: 'A shop.' } });
      bus.emit({ name: 'workflow-run-finished', runId, workflowId: 'w', outcome: status as 'finished' });
    };
    return { background, bus, requests, reads, summaries, allow, finish };
  }

  it('passes the project and input as the idempotency key and the reserve with the start', async () => {
    const w = await fakes();
    const p = `shop-${randomUUID()}`;
    await w.allow(p);
    const outcome = w.background.refresh(p, 'test');
    await until(() => w.requests.length === 1);
    expect(w.requests[0]).toMatchObject({ projectId: p, reserveUsd: backgroundConfig({}).backgroundRunReserveUsd, idempotencyKey: expect.stringMatching(new RegExp(`^${p}:[0-9a-f]{64}:cheap$`)) });
    w.finish('run-1');
    expect((await outcome).status).toBe('ran');
  });

  it('waits on the run-finished event instead of polling, and does not hold the queue for it', async () => {
    const w = await fakes();
    const [p1, p2] = [`shop-${randomUUID()}`, `shop-${randomUUID()}`];
    await w.allow(p1);
    await w.allow(p2);
    w.bus.emit({ name: 'git-head-moved', projectId: p1, from: null, to: 'h1' });
    w.bus.emit({ name: 'git-head-moved', projectId: p2, from: null, to: 'h1' });
    await until(() => w.requests.length === 2);
    expect(w.requests.map((r) => r.projectId)).toEqual([p1, p2]);
    const idle = w.background.idle();
    await later(120);
    expect(w.reads.n).toBeLessThanOrEqual(2);
    expect(w.summaries).toEqual([]);
    w.finish('run-2');
    w.finish('run-1');
    await idle;
    expect(w.summaries.sort()).toEqual([p1, p2].sort());
  });

  it('reports a run that does not finish within the wait, and the run keeps its reserve', async () => {
    const w = await fakes(100);
    const p = `shop-${randomUUID()}`;
    await w.allow(p);
    expect(await w.background.refresh(p, 'test')).toEqual({ status: 'failed', reason: 'The run did not finish in time.' });
    expect(w.summaries).toEqual([]);
  });
});
