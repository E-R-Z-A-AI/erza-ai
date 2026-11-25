import { describe, expect, it } from 'vitest';
import type { InboxResponse, Persona, Project } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import type { EngineEvent, RunState } from '../../server/src/features/workflows/engine/port.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { SAMPLE } from '../support/workflow-sample.ts';
import { publishApproved } from '../support/workflow-manifest.ts';

const writer = scriptedProvider('writer', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: 'w-1' });
  ctx.emit({ kind: 'text', text: 'a draft of the notes' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 0.05 });
});
const reviewer = scriptedProvider('reviewer', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: 'r-1' });
  ctx.emit({ kind: 'text', text: 'looks fine' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 0.02 });
});

async function publishedSample(app: TestApp): Promise<{ workflowId: string; projectId: string }> {
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Notes' } })).body.project;
  const persona = async (name: string, profileId: string) => (await app.json<{ persona: Persona }>('/api/personas', { method: 'POST', body: { name, instructions: 'Do it.', profileId } })).body.persona.id;
  const [writerId, reviewerId] = [await persona('Writer', 'writer'), await persona('Reviewer', 'reviewer')];
  const definition = structuredClone(SAMPLE);
  for (const n of definition.nodes) if (n.type === 'agent.persona') (n.config as { personaId: string }).personaId = n.id === 'write' ? writerId : reviewerId;
  const created = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Release notes' } })).body;
  await app.json(`/api/workflows/${created.workflow.id}/draft`, { method: 'PUT', body: { revision: created.draft.revision, definition } });
  await publishApproved(app, created.workflow.id);
  return { workflowId: created.workflow.id, projectId: project.id };
}

describe('workflow runs over HTTP', () => {
  it('starts a run whose steps are real sessions, shows its approval in the Inbox, and answers it exactly once', async () => {
    const app = makeApp({}, [writer, reviewer]);
    const bus: string[] = [];
    app.services.events.on((e) => bus.push(e.name));
    try {
      expect((await app.json('/api/workflow-runs')).body).toEqual({ runs: [] });
      expect(app.services.databases.exists()).toBe(false);
      const { workflowId, projectId } = await publishedSample(app);

      expect((await app.json(`/api/workflows/${workflowId}/runs`, { method: 'POST', body: { input: [] } })).status).toBe(400);
      expect((await app.json('/api/workflows/nope/runs', { method: 'POST', body: {} })).status).toBe(404);
      expect((await app.json(`/api/workflows/${workflowId}/runs`, { method: 'POST', body: { runAs: 'somebody' } })).status).toBe(403);

      const started = await app.json<{ runId: string }>(`/api/workflows/${workflowId}/runs`, { method: 'POST', body: { input: { topic: 'release' }, projectId } });
      expect(started.status).toBe(201);
      const id = started.body.runId;
      const run = () => app.json<{ run: RunState }>(`/api/workflow-runs/${id}`).then((r) => r.body.run);
      await waitFor(async () => (await run()).status === 'waiting', 30_000);
      expect((await run()).values.draft).toBe('a draft of the notes');
      expect(app.sessions.list().map((s) => s.provider).sort()).toEqual(['writer']);

      const inbox = (await app.json<InboxResponse>('/api/inbox')).body;
      const item = inbox.items.find((i) => i.id.startsWith('workflow-approval:'))!;
      expect(item).toMatchObject({ kind: 'approval', title: 'Release notes: approve', detail: 'Approve the draft?\ndraft: a draft of the notes', open: { view: 'workflows', workflowId, focus: id }, action: { label: 'Approve', method: 'POST' } });
      expect((await app.json('/api/inbox/dismiss', { method: 'POST', body: { id: item.id } })).status).toBe(409);

      expect((await app.json(item.action!.path, { method: 'POST', body: { decision: 'maybe' } })).status).toBe(400);
      expect((await app.json(item.action!.path, { method: 'POST', body: item.action!.body })).status).toBe(200);
      const again = await app.json<{ error: string }>(item.dismiss!.path, { method: 'POST', body: item.dismiss!.body });
      expect(again.status).toBe(409);
      expect(again.body.error).toContain('already answered');

      await waitFor(async () => (await run()).status === 'finished', 30_000);
      expect((await run()).values).toEqual({ draft: 'a draft of the notes', review: 'looks fine' });
      expect(app.sessions.list().map((s) => s.provider).sort()).toEqual(['reviewer', 'writer']);
      expect((await app.json<InboxResponse>('/api/inbox')).body.items.some((i) => i.id.startsWith('workflow-approval:'))).toBe(false);
      expect(bus).toEqual(expect.arrayContaining(['workflow-run-finished', 'inbox-changed']));

      const all = (await app.json<{ events: EngineEvent[] }>(`/api/workflow-runs/${id}/events`)).body.events;
      expect(all.at(-1)!.kind).toBe('run-finished');
      const missed = (await app.json<{ events: EngineEvent[] }>(`/api/workflow-runs/${id}/events?fromSeq=3`)).body.events;
      expect(missed).toEqual(all.slice(3));
      const header = await app.request(`/api/workflow-runs/${id}/events`, { headers: { 'last-event-id': '3' } });
      expect((await header.json() as { events: unknown[] }).events).toEqual(all.slice(3));
      expect((await app.json(`/api/workflow-runs/${id}/events?fromSeq=-1`)).status).toBe(400);
      expect((await app.json<{ runs: { id: string }[] }>('/api/workflow-runs')).body.runs.map((r) => r.id)).toEqual([id]);

      expect((await app.json('/api/workflow-runs/missing')).status).toBe(404);
      expect((await app.json(`/api/workflow-runs/${id}/cancel`, { method: 'POST', body: {} })).status).toBe(409);
    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('cancels a run that waits for an approval, and its Inbox item goes with it', async () => {
    const app = makeApp({}, [writer, reviewer]);
    try {
      const { workflowId, projectId } = await publishedSample(app);
      const id = (await app.json<{ runId: string }>(`/api/workflows/${workflowId}/runs`, { method: 'POST', body: { projectId } })).body.runId;
      const run = () => app.json<{ run: RunState }>(`/api/workflow-runs/${id}`).then((r) => r.body.run);
      await waitFor(async () => (await run()).status === 'waiting', 30_000);
      expect((await app.json(`/api/workflow-runs/${id}/cancel`, { method: 'POST', body: { reason: 'changed my mind' } })).status).toBe(200);
      const cancelled = await run();
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.openInterrupts).toEqual([]);
      expect((await app.json<InboxResponse>('/api/inbox')).body.items.some((i) => i.id.startsWith('workflow-approval:'))).toBe(false);
    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('fails a runtime step with no project, saying what is missing', async () => {
    const app = makeApp({}, [writer, reviewer]);
    try {
      const { workflowId } = await publishedSample(app);
      const id = (await app.json<{ runId: string }>(`/api/workflows/${workflowId}/runs`, { method: 'POST', body: {} })).body.runId;
      await waitFor(async () => (await app.json<{ run: RunState }>(`/api/workflow-runs/${id}`)).body.run.status === 'failed', 30_000);
      expect((await app.json<{ run: RunState }>(`/api/workflow-runs/${id}`)).body.run.failure).toContain('Runs in project');
    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('ties a workflow made inside a project to it, so a run started with no project still works there', async () => {
    const app = makeApp({}, [writer, reviewer]);
    try {
      const { workflowId, projectId } = await publishedSample(app);
      expect((await app.json('/api/workflows', { method: 'POST', body: { name: 'Nowhere', projectId: 'no-such-project' } })).status).toBe(404);
      const created = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Inside', projectId } })).body;
      expect((created.draft.definition as WorkflowDefinition).settings?.projectId).toBe(projectId);
      const definition = { ...(await app.json<WorkflowResponse>(`/api/workflows/${workflowId}`)).body.draft.definition as WorkflowDefinition, settings: { projectId } };
      await app.json(`/api/workflows/${created.workflow.id}/draft`, { method: 'PUT', body: { revision: created.draft.revision, definition } });
      await publishApproved(app, created.workflow.id);
      const id = (await app.json<{ runId: string }>(`/api/workflows/${created.workflow.id}/runs`, { method: 'POST', body: {} })).body.runId;
      await waitFor(async () => ['waiting', 'failed', 'succeeded'].includes((await app.json<{ run: RunState }>(`/api/workflow-runs/${id}`)).body.run.status), 30_000);
      const run = (await app.json<{ run: RunState }>(`/api/workflow-runs/${id}`)).body.run;
      expect(run.failure ?? '').not.toContain('Runs in project');
      expect(run.status).toBe('waiting');
    } finally { await app.services.databases.close(); }
  }, 120_000);
});
