import { describe, expect, it } from 'vitest';
import type { HandoffRecordListResponse, HandoffRecordResponse, Project, SessionResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

let release: () => void = () => {};
const working = scriptedProvider('working', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'w-1' });
  ctx.emit({ kind: 'text', text: 'Agreed: no schema changes' });
  await new Promise<void>((resolve) => { release = resolve; });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

describe('the agent records a decision', () => {
  it('mid-turn, through its own session token only, and the record keeps it past the end of the turn', async () => {
    const app = makeApp({}, [working]);
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Decide' } })).body.project;
    const other = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Other' } })).body.project;
    const started = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'working', prompt: 'plan the schema' } })).body.session;
    await waitFor(async () => app.sessions.get(started.id)?.status === 'running');
    const token = app.sessions.tokens.issue({ sessionId: started.id, projectId: project.id });
    const call = (projectId: string, as: string | undefined) => app.request(`/api/projects/${projectId}/tools/record-decision`, { method: 'POST', body: { text: 'Do not change the schema', why: 'clients read it' }, ...(as ? { token: as } : {}) });

    expect((await call(project.id, undefined)).status).toBe(403);
    expect((await call(other.id, token)).status).toBe(403);
    const kept = await call(project.id, token);
    expect(kept.status).toBe(200);
    const record = ((await kept.json()) as HandoffRecordResponse).record!;
    expect(record.decisions).toEqual([expect.objectContaining({ text: 'Do not change the schema', why: 'clients read it', by: 'agent', turn: 1 })]);

    release();
    await waitFor(async () => app.sessions.get(started.id)?.status === 'completed');
    const after = (await app.json<HandoffRecordResponse>(`/api/sessions/${started.id}/handoff-record`)).body.record!;
    await waitFor(async () => (await app.json<HandoffRecordResponse>(`/api/sessions/${started.id}/handoff-record`)).body.record?.state.stoppedAt === 'Agreed: no schema changes');
    expect(after.decisions.map((d) => d.text)).toEqual(['Do not change the schema']);
    expect(after.archive).toEqual([]);
  });

  it("refuses over-long text instead of clipping it, and stops at the configured count; and the person's own Keep is not counted", async () => {
    const app = makeApp({ ACC_HANDOFF_AGENT_DECISIONS: '2', ACC_HANDOFF_RECORD_CHARS: '40' }, [working]);
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Caps' } })).body.project;
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'working', prompt: 'plan' } })).body.session.id;
    await waitFor(async () => app.sessions.get(id)?.status === 'running');
    const token = app.sessions.tokens.issue({ sessionId: id, projectId: project.id });
    const keep = (t: TestApp, body: Record<string, unknown>) => t.json<{ error?: string }>(`/api/projects/${project.id}/tools/record-decision`, { method: 'POST', body, token });

    const long = await keep(app, { text: 'x'.repeat(41) });
    expect(long.status).toBe(400);
    expect(long.body.error).toContain('40 characters');
    expect((await keep(app, { text: 'Use soft delete', why: 'y'.repeat(41) })).status).toBe(400);
    expect((await keep(app, { text: 'Use soft delete' })).status).toBe(200);
    expect((await keep(app, { text: 'Keep the API stable' })).status).toBe(200);
    expect((await keep(app, { text: 'A third one' })).status).toBe(409);
    expect((await app.json(`/api/sessions/${id}/decisions`, { method: 'POST', body: { text: 'Ship on Friday' } })).status).toBe(200);
    expect((await app.json<HandoffRecordResponse>(`/api/sessions/${id}/handoff-record`)).body.record!.decisions.map((d) => [d.text, d.by])).toEqual([['Use soft delete', 'agent'], ['Keep the API stable', 'agent'], ['Ship on Friday', 'person']]);
    release();
    await waitFor(async () => app.sessions.get(id)?.status === 'completed');
  });
});

describe('the project handoff record list', () => {
  it('shows this project\'s automatic records newest first, bounded by config, with a readable goal', async () => {
    const app = makeApp({ ACC_HANDOFF_RECORDS_LISTED: '1' }, [working]);
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Listed' } })).body.project;
    const ids: string[] = [];
    for (const prompt of ['first chat', 'second chat']) {
      const s = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'working', prompt } })).body.session;
      ids.push(s.id);
      await waitFor(async () => app.sessions.get(s.id)?.status === 'running');
      release();
      await waitFor(async () => app.sessions.get(s.id)?.status === 'completed');
      await waitFor(async () => (await app.json<HandoffRecordResponse>(`/api/sessions/${s.id}/handoff-record`)).body.record !== null);
    }
    const list = (await app.json<HandoffRecordListResponse>(`/api/projects/${project.id}/handoff-records`)).body;
    expect(list).toMatchObject({ total: 2 });
    expect(list.records).toEqual([expect.objectContaining({ sessionId: ids[1], goal: 'second chat', open: 0 })]);
  });
});
