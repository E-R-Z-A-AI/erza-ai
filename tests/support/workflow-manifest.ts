import type { WorkflowDefinition, WorkflowPin, WorkflowPublishResponse, WorkflowResponse } from '../../contracts/workflows.ts';
import type { WorkflowStore } from '../../server/src/features/workflows/index.ts';
import type { TestApp } from './app.ts';

const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });

export const httpDefinition = (url: string, extra: Record<string, unknown> = {}): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { page: { schema: {}, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'call', type: 'http.request', config: { method: 'GET', url, output: 'page', ...extra } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [edge('start', 'call'), edge('call', 'end')],
});

export const quietDefinition = (): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'end', type: 'flow.end', config: {} }], edges: [edge('start', 'end')],
});

export async function draftOf(app: TestApp, definition: WorkflowDefinition, name = 'Manifest test'): Promise<string> {
  const created = await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name } });
  await app.json(`/api/workflows/${created.body.workflow.id}/draft`, { method: 'PUT', body: { revision: 1, definition, layout: { nodes: {} } } });
  return created.body.workflow.id;
}

export const publish = (app: TestApp, id: string) => app.json<WorkflowPublishResponse>(`/api/workflows/${id}/publish`, { method: 'POST' });

export async function saveDefinition(app: TestApp, id: string, definition: WorkflowDefinition): Promise<void> {
  const got = await app.json<WorkflowResponse>(`/api/workflows/${id}`);
  await app.json(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: got.body.draft.revision, definition, layout: { nodes: {} } } });
}

export async function publishApproved(app: TestApp, id: string): Promise<WorkflowPublishResponse> {
  const r = await publish(app, id);
  if (r.body.approval === 'required') await app.json(`/api/workflows/${id}/versions/${r.body.version.id}/approve`, { method: 'POST', body: { manifestHash: r.body.manifestHash } });
  return r.body;
}

export async function publishViaStore(store: Pick<WorkflowStore, 'publish' | 'approveVersion'>, id: string, ...args: [by: string, pins?: WorkflowPin[], expectedHash?: string]) {
  const r = await store.publish(id, ...args);
  if (r.approval === 'required') await store.approveVersion(id, r.version.id, r.manifestHash, 'person:test');
  return r;
}

export async function publishOk(app: TestApp, id: string): Promise<{ status: number; body: WorkflowPublishResponse }> {
  const r = await publish(app, id);
  if (r.body.approval === 'required') await app.json(`/api/workflows/${id}/versions/${r.body.version.id}/approve`, { method: 'POST', body: { manifestHash: r.body.manifestHash } });
  return r;
}
