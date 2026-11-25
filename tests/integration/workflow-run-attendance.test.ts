import { afterEach, describe, expect, it } from 'vitest';
import { WorkflowDefinitionSchema } from '../../contracts/workflows.ts';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { RUN_MIGRATIONS } from '../../server/src/features/workflows/engine/migrations.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { DatabaseProviders, migrate } from '../../server/src/shared/infrastructure/database/index.ts';
import { cel, dynamicWorld, edge, flowDef, type DynamicWorld } from '../support/dynamic-world.ts';
import { tempDir } from '../support/fixture.ts';

const worlds: DynamicWorld[] = [];
const world = async () => { const w = await dynamicWorld(); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const out = { out: { schema: { type: 'string' }, reducer: 'last' as const } };
const kidDef = () => flowDef([{ id: 'work', type: 'agent.persona', config: { personaId: 'p1', prompt: 'read it', output: 'out' } }], [edge('start', 'work'), edge('work', 'end')], out);
const mapDef = (kid: string) => flowDef([{ id: 'fan', type: 'flow.map', config: { items: cel('[1, 2]'), workflowId: kid, output: 'results', concurrency: 1 } }], [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: { type: 'array' }, reducer: 'last' } });
const subDef = (kid: string) => flowDef([{ id: 'sub', type: 'flow.subworkflow', config: { workflowId: kid, output: 'got' } }], [edge('start', 'sub'), edge('sub', 'end')], { got: { schema: {}, reducer: 'last' } });

describe('attendance of a run and its children', () => {
  it('AC-7: a child of a hand-started run is attended when flow.map or flow.subworkflow starts it; a child of a scheduled run is not', async () => {
    const w = await world();
    const kid = w.publish(kidDef(), 'kid');
    for (const parent of [mapDef(kid), subDef(kid)]) {
      const id = w.publish(parent);
      await w.until(await w.run(id), 'finished');
      await w.until(await w.service.start({ workflowId: id, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), trigger: { kind: 'schedule', id: 's' } }), 'finished');
    }
    expect(w.calls.runtime.map((c) => c.attended)).toEqual([true, true, false, false, true, false]);
    const kids = (await w.runsOf(kid)).filter((r) => r.parentRunId);
    expect(kids.every((r) => r.triggerKind === 'event')).toBe(true);
  });

  it('AC-S2: a child started by an agent\'s workflow tool is unattended whatever its parent is; no input or definition field sets attended', async () => {
    const w = await world();
    const kid = w.publish(kidDef(), 'kid');
    const parentId = await w.run(w.publish(flowDef([], [edge('start', 'end')])));
    const parent = (await w.runs.get(parentId))!;
    expect(parent.attended).toBe(true);
    const child = await w.bindings.flow!.startChild({ workflowId: kid, input: {}, parent: { id: parent.id, scope: parent.scope, runAs: parent.runAs, projectId: null }, from: 'tool' });
    await w.until(child, 'finished');
    expect((await w.runs.get(child))!.attended).toBe(false);
    const noFrom = await w.bindings.flow!.startChild({ workflowId: kid, input: {}, parent: { id: parent.id, scope: parent.scope, runAs: parent.runAs, projectId: null }, from: undefined as never });
    await w.until(noFrom, 'finished');
    expect((await w.runs.get(noFrom))!.attended).toBe(false);

    const scheduled = await w.service.start({ workflowId: kid, input: { attended: true }, scope: PERSONAL_SCOPE, actor: localOwner(), trigger: { kind: 'schedule', id: 's' }, ...({ attended: true } as object) });
    await w.until(scheduled, 'finished');
    expect((await w.runs.get(scheduled))!.attended).toBe(false);
    expect(w.calls.runtime.map((c) => c.attended)).toEqual([false, false, false]);
    expect(WorkflowDefinitionSchema.safeParse({ ...kidDef(), settings: { attended: true } }).success).toBe(false);
  });

  it('AC-7: stored root runs keep their value after the migration: a manual root is attended, a child or any other trigger is not', async () => {
    const databases = new DatabaseProviders({ dataDir: tempDir('attendance-migrate'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    try {
      const db = await databases.store('structured');
      const before = RUN_MIGRATIONS.findIndex((m) => m.id === '010-run-item');
      await migrate(db, 'workflow-runs', RUN_MIGRATIONS.slice(0, before));
      const insert = (id: string, kind: string, parent: string | null) => db.run("INSERT INTO run (id, workflow_id, version_id, adapter, scope_kind, scope_id, run_as, trigger_ref, state, input, vars, started_at, parent_run_id) VALUES ($1, 'w', 'v', 'own', 'personal', 'owner', 'owner', $2, 'finished', '{}', '{}', '2026-01-01T00:00:00.000Z', $3)", [id, JSON.stringify({ kind, id: null }), parent]);
      await insert('manual-root', 'manual', null);
      await insert('manual-child', 'manual', 'manual-root');
      await insert('schedule-root', 'schedule', null);
      await insert('event-child', 'event', 'manual-root');
      await migrate(db, 'workflow-runs', RUN_MIGRATIONS);
      const rows = await db.query<{ id: string; attended: boolean; item: unknown }>('SELECT id, attended, item FROM run ORDER BY id');
      expect(Object.fromEntries(rows.map((r) => [r.id, r.attended]))).toEqual({ 'event-child': false, 'manual-child': false, 'manual-root': true, 'schedule-root': false });
      expect(rows.every((r) => r.item === null)).toBe(true);
    } finally { await databases.close(); }
  });

  it('AC-8: in a child of a hand-started map, a request carries the item label and its answer continues only that item', async () => {
    const w = await world();
    const ask = w.publish(flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'May I?' } }, { id: 'work', type: 'agent.persona', config: { personaId: 'p1', prompt: 'read it', output: 'out' } }], [edge('start', 'ask'), edge('ask', 'work', 'approved'), edge('ask', 'end', 'rejected'), edge('work', 'end')], out), 'ask');
    const loop = w.publish(flowDef([{ id: 'fan', type: 'flow.map', config: { items: cel('["alpha", "beta"]'), workflowId: ask, output: 'results', concurrency: 2, label: cel('"Spec " + item') } }], [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: { type: 'array' }, reducer: 'last' } }));
    const id = await w.run(loop);
    const kids = await w.waitFor(async () => { const k = (await w.runsOf(ask)).filter((r) => r.status === 'waiting'); return k.length === 2 ? k.sort((a, b) => a.item!.index - b.item!.index) : null; });
    expect(kids.every((k) => k.attended)).toBe(true);
    const asked = await Promise.all(kids.map(async (k) => (await w.state(k.id)).openInterrupts[0]));
    expect(asked.map((q) => q.question)).toEqual(['May I? (Spec alpha)', 'May I? (Spec beta)']);
    await w.service.answer(kids[1].id, PERSONAL_SCOPE, asked[1].id, 'approve', undefined, localOwner());
    await w.until(kids[1].id, 'finished');
    expect((await w.state(kids[0].id)).status).toBe('waiting');
    expect((await w.state(id)).status).toBe('waiting');
    expect(w.calls.runtime).toEqual([expect.objectContaining({ runId: kids[1].id, attended: true, item: { index: 1, label: 'Spec beta', parallel: true } })]);
  });

  it('AC-8: the session of an item step is titled with the item label, so its requests reach the Inbox under it', async () => {
    const more: { title?: string }[] = [];
    const record = { id: 's1', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] };
    const run = sessionStep({
      labelChars: 120, pollMs: 1,
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: ((_p: unknown, _r: unknown, _t: unknown, _m: unknown, m: { title?: string }) => { more.push(m); return record; }) as never, get: () => record as never, cancel: () => true as never },
      projects: { get: () => ({ id: 'proj' }) as never },
      personas: { open: async () => ({ session: { id: 'p1', name: 'P', denies: ['write'] }, text: 't', profileId: 'claude' }) },
    });
    await run({ projectId: 'proj', personaId: 'p1', prompt: 'go', nodeId: 'review', attended: true, item: { index: 0, label: 'Spec alpha', parallel: true }, onHandle: () => {}, signal: new AbortController().signal } as never);
    expect(more[0].title).toBe('Spec alpha: Workflow step review');
  });
});
