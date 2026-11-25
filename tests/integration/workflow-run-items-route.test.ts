import { afterEach, describe, expect, it } from 'vitest';
import type { RunItemsResponse, WorkflowDefinition } from '../../contracts/workflows.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { draftOf, publishApproved } from '../support/workflow-manifest.ts';

const apps: TestApp[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((a) => a.services.databases.close().catch(() => {}))); });

const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });
const def = (nodes: WorkflowDefinition['nodes'], state: WorkflowDefinition['state']): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }],
  edges: [edge('start', nodes[0].id), edge(nodes[0].id, 'end')],
});

describe('the items of a map step of a run', () => {
  it('AC-14: pages a map\'s items and refuses a run of another scope', async () => {
    const app = makeApp({ ACC_WORKFLOW_ITEMS_PAGE: '2' });
    apps.push(app);
    const kid = await draftOf(app, def([{ id: 'keep', type: 'data.set', config: { key: 'got', value: { lang: 'cel', src: 'inputs.item' } } }], { got: { schema: {}, reducer: 'last' } }), 'Item');
    await publishApproved(app, kid);
    const loop = await draftOf(app, def([{ id: 'fan', type: 'flow.map', config: { items: { lang: 'cel', src: '["a", "b", "c"]' }, workflowId: kid, output: 'r', concurrency: 1, label: { lang: 'cel', src: '"Spec " + item' } } }], { r: { schema: {}, reducer: 'last' } }), 'Loop');
    await publishApproved(app, loop);
    const { runId } = (await app.json<{ runId: string }>(`/api/workflows/${loop}/runs`, { method: 'POST', body: {} })).body;
    await waitFor(async () => (await app.services.workflowRuns.runs.get(runId))?.status === 'finished');

    const first = (await app.json<RunItemsResponse>(`/api/workflow-runs/${runId}/items?node=fan`)).body;
    expect(first.items.map((i) => [i.index, i.label, i.status])).toEqual([[0, 'Spec a', 'done'], [1, 'Spec b', 'done']]);
    expect(first.items.every((i) => i.runId && i.cardId === null)).toBe(true);
    expect(first.next).toBe('1');
    const second = (await app.json<RunItemsResponse>(`/api/workflow-runs/${runId}/items?node=fan&after=${first.next}`)).body;
    expect(second).toEqual({ items: [expect.objectContaining({ index: 2, label: 'Spec c', status: 'done' })], next: null });
    expect((await app.json<RunItemsResponse>(`/api/workflow-runs/${runId}/items?node=nothing`)).body).toEqual({ items: [], next: null });
    expect((await app.json(`/api/workflow-runs/${runId}/items?node=bad%20id`)).status).toBe(400);

    const foreign = await app.services.workflowRuns.runs.create({ workflowId: loop, versionId: 'v', adapter: 'own', input: {}, opts: { scope: { kind: 'client', id: 'c1' }, runAs: 'owner', trigger: null } });
    expect((await app.json(`/api/workflow-runs/${foreign.id}/items?node=fan`)).status).toBe(404);
    expect((await app.json('/api/workflow-runs/no-such-run/items?node=fan')).status).toBe(404);
  });
});
