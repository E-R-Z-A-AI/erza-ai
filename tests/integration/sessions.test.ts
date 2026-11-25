import { afterAll, describe, expect, it } from 'vitest';
import type { ProviderAdapter, TurnContext } from '../../server/src/features/sessions/index.ts';
import { plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

// A scripted provider: it drives the session manager through the same callbacks a real SDK turn uses, so the
// lifecycle (streaming, approvals, cancel, resume, persistence) is tested without spending a model call.
// Real Claude Code and Codex runs live in tests/runtime.
const seen: { resume: (string | null)[] } = { resume: [] };
type Behaviour = 'normal' | 'approval' | 'slow' | 'auth-error' | 'no-result';
const scripted = (behaviour: Behaviour) => async (ctx: TurnContext) => {
  seen.resume.push(ctx.resume);
  ctx.emit({ kind: 'init', providerSessionId: 'provider-session-1', model: 'scripted' });
  if (behaviour === 'auth-error') throw new Error('Invalid API key · Please run /login');
  ctx.emit({ kind: 'text', text: `working on: ${ctx.prompt}` });
  if (behaviour === 'approval') {
    const decision = await ctx.requestApproval('Write', 'src/app/new.py', ctx.signal);
    ctx.emit({ kind: 'tool', phase: 'result', toolId: 't1', name: 'Write', summary: 'src/app/new.py', isError: !decision.allow, output: decision.allow ? 'written' : decision.reason });
  }
  if (behaviour === 'slow') {
    await new Promise<void>((resolve) => { const t = setTimeout(resolve, 30_000); ctx.signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }); });
    if (ctx.signal.aborted) return;
  }
  if (behaviour !== 'no-result') ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1 });
};

const runners = (b: Behaviour): ProviderAdapter[] => [scriptedProvider('claude', scripted(b)), scriptedProvider('codex', scripted(b), { capabilities: { approvals: false, resume: true, cancel: true, hookEvents: false } })];
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

async function setup(behaviour: Behaviour, env: Record<string, string> = {}, data?: string): Promise<{ app: TestApp; projectId: string; data: string }> {
  const dataDir = data ?? tempDir('sess');
  const app = makeApp(env, runners(behaviour), dataDir);
  const repo = plainRepo('sess');
  dirs.push(repo);
  const r = await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: repo } });
  return { app, projectId: r.body.project.id, data: dataDir };
}

const start = (app: TestApp, projectId: string, extra: Record<string, unknown> = {}) =>
  app.json<{ session: { id: string } }>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'add a file', ...extra } });

const status = async (app: TestApp, id: string) => (await app.json<{ session: { status: string; events: any[]; providerSessionId: string | null } }>(`/api/sessions/${id}`)).body.session;

describe('session lifecycle through the bridge', () => {
  it('streams events as NDJSON until the session ends', async () => {
    const { app, projectId } = await setup('normal');
    const created = await start(app, projectId);
    expect(created.status).toBe(201);
    const response = await app.request(`/api/sessions/${created.body.session.id}/stream?after=0`);
    expect(response.headers.get('content-type')).toContain('application/x-ndjson');
    const lines = (await response.text()).trim().split('\n').map((l) => JSON.parse(l));
    const kinds = lines.map((l) => l.kind);
    expect(kinds).toContain('init');
    expect(kinds).toContain('text');
    expect(kinds).toContain('result');
    expect(lines.at(-1)).toMatchObject({ kind: 'status', status: 'completed' });
    expect(lines.map((l) => l.seq)).toEqual([...lines.map((l) => l.seq)].sort((a, b) => a - b));
  });

  it('waits for an approval and continues with the decision', async () => {
    const { app, projectId } = await setup('approval');
    const allowed = (await start(app, projectId)).body.session.id;
    const pending = await waitFor(async () => (await status(app, allowed)).events.find((e) => e.kind === 'approval' && e.state === 'pending'));
    expect((await status(app, allowed)).status).toBe('awaiting-approval');
    expect((await app.json(`/api/sessions/${allowed}/approvals/${pending.approvalId}`, { method: 'POST', body: { decision: 'maybe' } })).status).toBe(400);
    expect((await app.json(`/api/sessions/${allowed}/approvals/${pending.approvalId}`, { method: 'POST', body: { decision: 'allow' } })).status).toBe(200);
    const done = await waitFor(async () => { const s = await status(app, allowed); return s.status === 'completed' && s; });
    expect(done.events.find((e) => e.kind === 'tool')).toMatchObject({ isError: false, output: 'written' });
    expect((await app.json(`/api/sessions/${allowed}/approvals/${pending.approvalId}`, { method: 'POST', body: { decision: 'allow' } })).status).toBe(409);

    const denied = (await start(app, projectId)).body.session.id;
    const second = await waitFor(async () => (await status(app, denied)).events.find((e) => e.kind === 'approval' && e.state === 'pending'));
    await app.json(`/api/sessions/${denied}/approvals/${second.approvalId}`, { method: 'POST', body: { decision: 'deny' } });
    const after = await waitFor(async () => { const s = await status(app, denied); return s.status === 'completed' && s; });
    expect(after.events.find((e) => e.kind === 'tool')).toMatchObject({ isError: true, output: 'Denied in ERZA.' });
  });

  it('denies an approval nobody answers in time', async () => {
    const { app, projectId } = await setup('approval', { ACC_APPROVAL_TIMEOUT_MS: '300' });
    const id = (await start(app, projectId)).body.session.id;
    const done = await waitFor(async () => { const s = await status(app, id); return s.status === 'completed' && s; });
    expect(done.events.filter((e) => e.kind === 'approval').at(-1)).toMatchObject({ state: 'expired' });
    expect(done.events.find((e) => e.kind === 'tool')).toMatchObject({ isError: true });
  });

  it('cancels a running session and resumes a finished one with its provider id', async () => {
    const { app, projectId } = await setup('slow');
    const id = (await start(app, projectId)).body.session.id;
    await waitFor(async () => (await status(app, id)).status === 'running');
    expect((await app.json<{ cancelled: boolean }>(`/api/sessions/${id}/cancel`, { method: 'POST' })).body.cancelled).toBe(true);
    const cancelled = await waitFor(async () => { const s = await status(app, id); return s.status === 'cancelled' && s; });
    expect(cancelled.providerSessionId).toBe('provider-session-1');
    expect((await app.json(`/api/sessions/${id}/continue`, { method: 'POST', body: { prompt: '' } })).status).toBe(400);
    seen.resume.length = 0;
    expect((await app.json(`/api/sessions/${id}/continue`, { method: 'POST', body: { prompt: 'go on' } })).status).toBe(202);
    expect((await app.json(`/api/sessions/${id}/continue`, { method: 'POST', body: { prompt: 'again' } })).status).toBe(409);
    // The runtime starts after the turn's restore point; a cancel before that stops the turn before it reaches the runtime.
    await waitFor(async () => seen.resume.length > 0);
    await app.json(`/api/sessions/${id}/cancel`, { method: 'POST' });
    await waitFor(async () => (await status(app, id)).status === 'cancelled');
    expect(seen.resume).toEqual(['provider-session-1']);
  });

  it('validates input and enforces the running-session limit', async () => {
    const { app, projectId } = await setup('slow', { ACC_MAX_RUNNING_SESSIONS: '1' });
    expect((await start(app, projectId, { provider: 'gpt' })).status).toBe(400);
    expect((await start(app, projectId, { prompt: '   ' })).status).toBe(400);
    expect((await start(app, 'nope')).status).toBe(404);
    const first = (await start(app, projectId)).body.session.id;
    expect((await start(app, projectId)).status).toBe(429);
    expect((await app.json(`/api/projects/${projectId}`, { method: 'DELETE' })).status).toBe(409);
    await app.json(`/api/sessions/${first}/cancel`, { method: 'POST' });
    await waitFor(async () => (await status(app, first)).status === 'cancelled');
  });

  it('turns provider errors and missing results into failed sessions with a reason', async () => {
    const auth = await setup('auth-error');
    const a = (await start(auth.app, auth.projectId)).body.session.id;
    const failed = await waitFor(async () => { const s = await status(auth.app, a); return s.status === 'failed' && s; });
    expect(failed.events.find((e) => e.kind === 'error').message).toMatch(/not signed in/);
    const silent = await setup('no-result');
    const b = (await start(silent.app, silent.projectId)).body.session.id;
    const ended = await waitFor(async () => { const s = await status(silent.app, b); return s.status === 'failed' && s; });
    expect(ended.events.find((e) => e.kind === 'error').message).toMatch(/without a result/);
  });

  it('keeps history across a bridge restart and marks interrupted runs', async () => {
    const first = await setup('slow');
    const id = (await start(first.app, first.projectId)).body.session.id;
    await waitFor(async () => (await status(first.app, id)).status === 'running');
    const restarted = makeApp({}, runners('normal'), first.data);
    const listed = await restarted.json<{ sessions: { id: string; status: string }[] }>('/api/sessions');
    expect(listed.body.sessions.find((s) => s.id === id)?.status).toBe('interrupted');
    await first.app.json(`/api/sessions/${id}/cancel`, { method: 'POST' });
  });

  it('renames a conversation and deletes a settled one for good, but never a running one', async () => {
    const slow = await setup('slow');
    const running = (await start(slow.app, slow.projectId)).body.session.id;
    await waitFor(async () => (await status(slow.app, running)).status === 'running');
    expect((await slow.app.json(`/api/sessions/${running}`, { method: 'DELETE' })).status).toBe(409);
    await slow.app.json(`/api/sessions/${running}/cancel`, { method: 'POST' });

    const { app, projectId, data } = await setup('normal');
    const id = (await start(app, projectId)).body.session.id;
    await waitFor(async () => (await status(app, id)).status === 'completed');
    expect((await app.json(`/api/sessions/${id}`, { method: 'PATCH', body: { title: '   ' } })).status).toBe(400);
    const renamed = await app.json<{ session: { title: string } }>(`/api/sessions/${id}`, { method: 'PATCH', body: { title: '  Rounding\nhelper  ' } });
    expect(renamed.body.session.title).toBe('Rounding helper');
    expect((await makeApp({}, runners('normal'), data).json<{ session: { title: string } }>(`/api/sessions/${id}`)).body.session.title).toBe('Rounding helper');

    expect((await app.json(`/api/sessions/${id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await app.json(`/api/sessions/${id}`)).status).toBe(404);
    const after = await makeApp({}, runners('normal'), data).json<{ sessions: { id: string }[] }>('/api/sessions');
    expect(after.body.sessions.some((s) => s.id === id)).toBe(false);
  });
});
