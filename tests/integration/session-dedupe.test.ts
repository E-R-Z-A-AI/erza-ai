import { describe, expect, it } from 'vitest';
import type { AssistantRouteResponse, Project, SessionResponse } from '../../contracts/api.ts';
import { makeApp, waitFor } from '../support/app.ts';
import { plainRepo } from '../support/fixture.ts';
import { ScriptedChat } from '../support/model-fakes.ts';
import { scriptedProvider } from '../support/providers.ts';

const quick = scriptedProvider('quick', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: 'quick-1' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});
const REQUEST = 'could you put together a summary of the parser?';

const setup = (env: Record<string, string> = {}) => makeApp(env, [quick]);
const register = async (app: ReturnType<typeof setup>) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: plainRepo('dedupe', `p${Math.random().toString(36).slice(2, 8)}`) } })).body.project;
const start = (app: ReturnType<typeof setup>, projectId: string, extra: Record<string, unknown> = {}) => app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'quick', prompt: REQUEST, ...extra } });

describe('starting a session twice', () => {
  it('answers a repeated request id with the first session, and a new id starts another', async () => {
    const app = setup();
    const p = await register(app);
    const first = await start(app, p.id, { requestId: 'r1' });
    const again = await start(app, p.id, { requestId: 'r1' });
    expect(first.status).toBe(201);
    expect(again.body.session.id).toBe(first.body.session.id);
    expect(app.sessions.list(p.id)).toHaveLength(1);
    const other = await start(app, p.id, { requestId: 'r2' });
    expect(other.body.session.id).not.toBe(first.body.session.id);
    expect(app.sessions.list(p.id)).toHaveLength(2);
  });

  it('runs a burst of the same request id once', async () => {
    const app = setup();
    const p = await register(app);
    const all = await Promise.all([1, 2, 3].map(() => start(app, p.id, { requestId: 'burst' })));
    expect(new Set(all.map((r) => r.body.session.id)).size).toBe(1);
    expect(app.sessions.list(p.id)).toHaveLength(1);
  });

  it('forgets a request id whose start failed, so the retry can succeed', async () => {
    const app = setup();
    const p = await register(app);
    expect((await start(app, p.id, { requestId: 'bad', provider: 'nothing' })).status).toBeGreaterThanOrEqual(400);
    expect((await start(app, p.id, { requestId: 'bad' })).status).toBe(201);
  });

  it('refuses a request id that is not text', async () => {
    const app = setup();
    const p = await register(app);
    expect((await start(app, p.id, { requestId: 7 })).status).toBe(400);
  });

  it('does not start an Ask ERZA proposal a second time when the person already started the same request', async () => {
    const app = setup({ ACC_ASSISTANT_THRESHOLD: '0.6', ACC_AUTO_CONFIRM_WAIT_MS: '2000' });
    app.services.models.chat = () => new ScriptedChat(JSON.stringify({ reason: 'test', route: 'session', target: 'none', confidence: 0.9 }));
    const p = await register(app);
    const proposal = await app.json<AssistantRouteResponse>('/api/assistant/route', { method: 'POST', body: { text: REQUEST, projectId: p.id } });
    expect(proposal.body.proposal?.startsAt).toBeTruthy();
    await start(app, p.id);
    await waitFor(async () => app.services.audit.snapshot({ area: 'assistant' }).rows.some((r) => r.action === 'proposal started without an answer'));
    const row = app.services.audit.snapshot({ area: 'assistant' }).rows.find((r) => r.action === 'proposal started without an answer');
    expect(row).toMatchObject({ outcome: 'skipped' });
    expect(app.sessions.list(p.id)).toHaveLength(1);
  });
});
