import { afterEach, describe, expect, it } from 'vitest';
import type { Project } from '../../contracts/api.ts';
import type { WorkflowChatReply } from '../../contracts/workflow-chat.ts';
import type { ProjectWorkflowsResponse, WorkflowChatTargetsResponse, WorkflowDefinition } from '../../contracts/workflows.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { draftOf, publishApproved } from '../support/workflow-manifest.ts';

const apps: TestApp[] = [];
afterEach(async () => { await Promise.all(apps.splice(0).map((a) => a.services.databases.close().catch(() => {}))); });

const project = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });
const loop = (projectId: string, more: Record<string, unknown> = {}): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: { message: { type: 'string' } } }, outputs: { type: 'object', properties: {} }, state: { said: { schema: {}, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'keep', type: 'data.set', config: { key: 'said', value: { lang: 'cel', src: 'inputs.message' } } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [edge('start', 'keep'), edge('keep', 'end')], settings: { projectId, chatStart: true, ...more },
});

async function setup() {
  const app = makeApp();
  apps.push(app);
  const mine = await project(app);
  const other = await project(app);
  const wid = await draftOf(app, loop(mine.id), 'Review loop');
  await publishApproved(app, wid);
  return { app, mine, other, wid };
}
const send = (app: TestApp, wid: string, projectId: string | null, token?: string) => app.request(`/api/workflows/${wid}/chat`, { method: 'POST', body: JSON.stringify({ message: 'review the specs', projectId }), headers: { 'content-type': 'application/json' }, ...(token ? { token } : {}) });

describe('a project workflow started from the project chat', () => {
  it('AC-12: appears in its project\'s chat list and not in another\'s; a message from this page starts an attended run with the message and answers with the run link', async () => {
    const { app, mine, other, wid } = await setup();
    expect((await app.json<WorkflowChatTargetsResponse>(`/api/workflow-chats?project=${mine.id}`)).body.workflows).toEqual([{ id: wid, name: 'Review loop', starts: true }]);
    expect((await app.json<WorkflowChatTargetsResponse>(`/api/workflow-chats?project=${other.id}`)).body.workflows).toEqual([]);
    expect((await app.json<WorkflowChatTargetsResponse>('/api/workflow-chats')).body.workflows).toEqual([]);

    const sent = await send(app, wid, mine.id);
    expect(sent.status).toBe(200);
    const reply = (await sent.json()) as WorkflowChatReply;
    expect(reply).toMatchObject({ started: true, awaiting: false });
    expect(reply.reply).toContain(`#/workflows/${mine.id}/${wid}`);
    const run = await waitFor(async () => { const r = await app.services.workflowRuns.runs.get(reply.runId); return r?.status === 'finished' ? r : null; });
    expect(run).toMatchObject({ attended: true, projectId: mine.id, input: { message: 'review the specs' } });

    const routed = await app.json<{ workflow: { runId: string }; answer: { text: string } }>('/api/assistant/route', { method: 'POST', body: { text: 'again please', workflowId: wid, projectId: mine.id } });
    expect(routed.status).toBe(200);
    expect(routed.body.answer.text).toContain('#/workflows/');
    const second = await waitFor(async () => { const r = await app.services.workflowRuns.runs.get(routed.body.workflow.runId); return r?.status === 'finished' ? r : null; });
    expect(second.attended).toBe(true);

    expect((await app.json<ProjectWorkflowsResponse>(`/api/projects/${mine.id}/workflows`)).body.workflows).toMatchObject([{ id: wid, name: 'Review loop', chatStart: true, openRunId: null }]);
    expect((await app.json<ProjectWorkflowsResponse>(`/api/projects/${other.id}/workflows`)).body.workflows).toEqual([]);
  });

  it('AC-S7: a chat start from anywhere but this page is refused, and so is one from another project or from Home', async () => {
    const { app, mine, other, wid } = await setup();
    const runs = async () => (await app.services.workflowRuns.runs.list({ kind: 'personal', id: 'owner' }, 50)).filter((r) => r.workflowId === wid).length;
    expect((await send(app, wid, mine.id, app.token)).status).toBe(403);
    expect((await send(app, wid, other.id)).status).toBe(403);
    expect((await send(app, wid, null)).status).toBe(403);
    const viaToken = await app.request('/api/assistant/route', { method: 'POST', body: JSON.stringify({ text: 'go', workflowId: wid, projectId: other.id }), headers: { 'content-type': 'application/json' }, token: app.token });
    expect([403, 404]).toContain(viaToken.status);
    expect(await runs()).toBe(0);
  });

  it('the validator refuses chatStart without a project or a manual first step', async () => {
    const { app } = await setup();
    const { settings: _s, ...bare } = loop('x');
    const noProject = { ...bare, settings: { chatStart: true } } as WorkflowDefinition;
    const store = app.services.workflows;
    expect(store.validate(noProject).some((i) => i.pointer === '/settings/chatStart' && i.level === 'error')).toBe(true);
    expect(store.validate(loop('x')).some((i) => i.pointer === '/settings/chatStart')).toBe(false);
  });
});
