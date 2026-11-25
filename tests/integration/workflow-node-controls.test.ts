import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowRemovalPreview, WorkflowResponse } from '../../contracts/workflows.ts';
import { reaching } from '../../server/src/features/workflows/engine/graph.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { publishOk } from '../support/workflow-manifest.ts';

const set = (id: string, key: string, n: number) => ({ id, type: 'data.set', config: { key, value: { lang: 'cel', src: String(n) } } });
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });
const chain = (patch: Record<string, unknown> = {}): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { ka: { schema: {}, reducer: 'last' }, kb: { schema: {}, reducer: 'last' }, kc: { schema: {}, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, set('a', 'ka', 1), { ...set('b', 'kb', 2), ...patch }, set('c', 'kc', 3), { id: 'end', type: 'flow.end', config: {} }],
  edges: [edge('start', 'a'), edge('a', 'b'), edge('b', 'c'), edge('c', 'end')],
});

async function publish(app: TestApp, name: string, def: WorkflowDefinition): Promise<string> {
  const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name } })).body;
  const id = made.workflow.id;
  expect((await app.json(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: def } })).status).toBe(200);
  expect((await publishOk(app, id)).status).toBe(200);
  return id;
}
async function finished(app: TestApp, workflowId: string, body: Record<string, unknown> = {}) {
  const { runId } = (await app.json<{ runId: string }>(`/api/workflows/${workflowId}/runs`, { method: 'POST', body })).body;
  const read = () => app.json<{ run: { status: string; values: Record<string, unknown> } }>(`/api/workflow-runs/${runId}`).then((r) => r.body.run);
  await waitFor(async () => ['finished', 'failed'].includes((await read()).status), 30_000);
  return { runId, run: await read() };
}

describe('node controls on the server', () => {
  it('skips a switched-off step, writes nothing for it, and goes on along its main exit', async () => {
    const app = makeApp();
    try {
      const id = await publish(app, 'Skipping', chain({ disabled: true }));
      const { run } = await finished(app, id);
      expect(run.status).toBe('finished');
      expect(run.values).toEqual({ ka: 1, kb: null, kc: 3 });
    } finally { await app.services.databases.close(); }
  });

  it('refuses a switched-off start and warns about a step with several exits', async () => {
    const app = makeApp();
    try {
      const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Rules' } })).body;
      const off = chain();
      off.nodes[0] = { ...off.nodes[0], disabled: true };
      const saved = (await app.json<WorkflowResponse>(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: off } })).body;
      expect(saved.issues).toEqual(expect.arrayContaining([expect.objectContaining({ level: 'error', nodeId: 'start', pointer: '/nodes/0/disabled' })]));

      const routed = chain();
      routed.nodes[2] = { id: 'b', type: 'flow.router', disabled: true, config: { cases: ['x'] } };
      routed.edges = [edge('start', 'a'), edge('a', 'b'), { from: 'b', fromPort: 'x', to: 'c', toPort: 'in', when: { lang: 'cel', src: 'true' } }, { from: 'b', fromPort: 'default', to: 'c', toPort: 'in' }, edge('c', 'end')];
      const next = (await app.json<WorkflowResponse>(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision: saved.draft.revision, definition: routed } })).body;
      expect(next.issues.filter((i) => i.nodeId === 'b' && i.level === 'warning').map((i) => i.message)).toEqual([expect.stringContaining('only the first, "x", is followed')]);
    } finally { await app.services.databases.close(); }
  });

  it('stops a test run after the named step and refuses a step that is not there', async () => {
    const app = makeApp();
    try {
      const id = await publish(app, 'Partial', chain());
      const { run } = await finished(app, id, { stopAfter: 'b' });
      expect(run.status).toBe('finished');
      expect(run.values).toEqual({ ka: 1, kb: 2, kc: null });
      expect((await app.json(`/api/workflows/${id}/runs`, { method: 'POST', body: { stopAfter: 'nope' } })).status).toBe(400);
    } finally { await app.services.databases.close(); }
  });

  it('knows which steps can reach a target', () => {
    const def = chain();
    def.edges.push(edge('start', 'end'));
    expect([...reaching(def, 'b')].sort()).toEqual(['a', 'b', 'start']);
  });
});

describe('deleting a workflow', () => {
  it('removes it with its runs, versions, grants and schedules, and leaves other workflows alone', async () => {
    const app = makeApp();
    try {
      const id = await publish(app, 'Doomed', chain());
      const other = await publish(app, 'Bystander', chain());
      await finished(app, id);
      await finished(app, id);
      await finished(app, other);
      await app.services.workflowRuns.grants.grant({ workflowId: id, toolKey: 'tool:x', by: 'test', hours: 1 });
      app.services.schedules.store.add({ projectId: 'p1', title: 'Nightly', prompt: '', providerId: '', mode: 'read-only', cadence: { kind: 'interval', hours: 24 }, enabled: false, connections: [], ceiling: null, timeZone: 'UTC', job: 'workflow', workflowId: id } as never);

      expect((await app.json<WorkflowRemovalPreview>(`/api/workflows/${id}/removal`)).body).toEqual({ runs: 2, running: 0 });
      expect((await app.json('/api/workflows/nope', { method: 'DELETE' })).status).toBe(404);
      const gone = await app.json<{ removed: WorkflowRemovalPreview }>(`/api/workflows/${id}`, { method: 'DELETE' });
      expect(gone).toMatchObject({ status: 200, body: { removed: { runs: 2 } } });

      expect((await app.json(`/api/workflows/${id}`)).status).toBe(404);
      expect((await app.json<{ workflows: { id: string }[] }>('/api/workflows')).body.workflows.map((w) => w.id)).not.toContain(id);
      const db = await app.services.workflowRuns.runs.database();
      expect(await db.query('SELECT id FROM run WHERE workflow_id = $1', [id])).toEqual([]);
      expect(await db.query('SELECT id FROM workflow_version WHERE workflow_id = $1', [id])).toEqual([]);
      expect(await app.services.workflowRuns.grants.list(id)).toEqual([]);
      expect(app.services.schedules.store.list().some((s) => s.workflowId === id)).toBe(false);
      expect((await app.json<{ runs: unknown[] }>(`/api/workflows/${other}/runs`)).body.runs).toHaveLength(1);
      expect((await app.json(`/api/workflows/${other}`)).status).toBe(200);
    } finally { await app.services.databases.close(); }
  });

  it('refuses while a run is in progress, until it is cancelled', async () => {
    const app = makeApp();
    try {
      const wait = chain();
      wait.nodes[2] = { id: 'b', type: 'human.approval', config: { message: 'Go on?' } };
      wait.edges = [edge('start', 'a'), edge('a', 'b'), { from: 'b', fromPort: 'approved', to: 'c', toPort: 'in' }, { from: 'b', fromPort: 'rejected', to: 'end', toPort: 'in' }, edge('c', 'end')];
      const id = await publish(app, 'Waiting', wait);
      const { runId } = (await app.json<{ runId: string }>(`/api/workflows/${id}/runs`, { method: 'POST', body: {} })).body;
      await waitFor(async () => (await app.json<{ run: { status: string } }>(`/api/workflow-runs/${runId}`)).body.run.status === 'waiting', 30_000);
      const refused = await app.json<{ error: string }>(`/api/workflows/${id}`, { method: 'DELETE' });
      expect(refused.status).toBe(409);
      expect(refused.body.error).toContain('Cancel');
      await app.json(`/api/workflow-runs/${runId}/cancel`, { method: 'POST', body: {} });
      expect((await app.json(`/api/workflows/${id}`, { method: 'DELETE' })).status).toBe(200);
    } finally { await app.services.databases.close(); }
  });
});
