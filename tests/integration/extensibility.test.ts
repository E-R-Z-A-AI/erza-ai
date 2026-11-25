import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { HealthResponse, OverviewResponse, SessionEvent, SessionResponse, SessionsResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { git, plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });
const repo = () => { const r = plainRepo('ext'); dirs.push(r); return r; };
const register = async (app: TestApp, folder: string) => (await app.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: folder } })).body.project.id;
const session = async (app: TestApp, id: string) => (await app.json<SessionResponse>(`/api/sessions/${id}`)).body;
const ended = (app: TestApp, id: string) => waitFor(async () => { const s = (await session(app, id)).session; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(s.status) && s; });
const statuses = (events: SessionEvent[]) => events.flatMap((e) => (e.kind === 'status' ? [e.status] : []));
const done = (ctx: TurnContext) => ctx.emit({ kind: 'result', ok: true, subtype: 'success' });

describe('scenario A: a provider added through the adapter boundary alone', () => {
  // Defined here only: no Claude or Codex code knows about it, and the bridge never ships it.
  const echo = scriptedProvider('echo', async (ctx) => {
    ctx.emit({ kind: 'init', providerSessionId: `echo-${ctx.mode}` });
    ctx.emit({ kind: 'text', text: `echo (${ctx.mode}): ${ctx.prompt}` });
    const decision = await ctx.requestApproval('Write', 'x.txt', ctx.signal);
    ctx.emit({ kind: 'log', text: decision.reason });
    done(ctx);
  }, { name: 'Echo', capabilities: { approvals: false, resume: false, cancel: true, hookEvents: false }, notice: { title: 'Echo', text: 'Test runtime.' } });

  it('is listed with its own modes and capabilities, runs, and cannot fake approvals or resume', async () => {
    const app = makeApp({}, [echo]);
    const projectId = await register(app, repo());
    const health = (await app.json<HealthResponse>('/api/health')).body;
    expect(health.providers.map((p) => p.id)).toEqual(['echo']);
    expect(health.providers[0]).toMatchObject({ name: 'Echo', defaultMode: 'default', capabilities: { approvals: false, resume: false }, executable: null, bundled: 'scripted, no executable' });

    expect((await app.json('/api/sessions', { method: 'POST', body: { projectId, provider: 'echo', prompt: 'hi', mode: 'turbo' } })).status).toBe(400);
    const created = await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'echo', prompt: 'hi', mode: 'careful' } });
    expect(created.status).toBe(201);
    const s = await ended(app, created.body.session.id);
    expect(s.status).toBe('completed');
    expect(s.mode).toBe('careful');
    expect(s.events.some((e) => e.kind === 'approval')).toBe(false);
    expect(s.events.find((e) => e.kind === 'log')).toMatchObject({ text: expect.stringMatching(/no approval support/) });
    expect((await session(app, s.id)).provider?.name).toBe('Echo');
    const resumed = await app.json<{ error: string }>(`/api/sessions/${s.id}/continue`, { method: 'POST', body: { prompt: 'again' } });
    expect(resumed.status).toBe(409);
    expect(resumed.body.error).toMatch(/cannot be continued/);
  });

  it('keeps the history of a runtime the bridge no longer offers, and refuses to continue it', async () => {
    const data = tempDir('ext-data');
    const first = makeApp({}, [echo], data);
    const projectId = await register(first, repo());
    const id = (await first.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'echo', prompt: 'hi' } })).body.session.id;
    await ended(first, id);
    const later = makeApp({}, [scriptedProvider('other', async (ctx) => done(ctx))], data);
    const view = await session(later, id);
    expect(view.session.provider).toBe('echo');
    expect(view.provider).toBeNull();
    const refused = await later.json<{ error: string }>(`/api/sessions/${id}/continue`, { method: 'POST', body: { prompt: 'again' } });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/does not provide/);
  });
});

describe('session lifecycle edges', () => {
  it('drops events a provider sends after its turn has settled, so they never land on a later turn', async () => {
    const contexts: TurnContext[] = [];
    const late = scriptedProvider('late', async (ctx) => {
      contexts.push(ctx);
      ctx.emit({ kind: 'init', providerSessionId: 'late-1' });
      done(ctx);
      setTimeout(() => ctx.emit({ kind: 'text', text: `late from turn ${contexts.length}` }), 20);
    });
    const app = makeApp({}, [late]);
    const projectId = await register(app, repo());
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'late', prompt: 'one' } })).body.session.id;
    await ended(app, id);
    await new Promise((r) => setTimeout(r, 100));
    expect((await app.json(`/api/sessions/${id}/continue`, { method: 'POST', body: { prompt: 'two' } })).status).toBe(202);
    await waitFor(async () => (await session(app, id)).session.turn === 2 && (await ended(app, id)));
    await new Promise((r) => setTimeout(r, 100));
    const s = (await session(app, id)).session;
    expect(s.events.filter((e) => e.kind === 'text')).toEqual([]);
    expect(statuses(s.events).at(-1)).toBe('completed');
  });

  it('cancelling while an approval waits goes straight to cancelled, never back to running', async () => {
    const asks = scriptedProvider('asks', async (ctx) => {
      ctx.emit({ kind: 'init', providerSessionId: 'asks-1' });
      await ctx.requestApproval('Bash', 'rm -rf build', ctx.signal);
      if (!ctx.signal.aborted) done(ctx);
    });
    const app = makeApp({}, [asks]);
    const projectId = await register(app, repo());
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'asks', prompt: 'go' } })).body.session.id;
    await waitFor(async () => (await session(app, id)).session.status === 'awaiting-approval');
    expect((await app.json<{ cancelled: boolean }>(`/api/sessions/${id}/cancel`, { method: 'POST' })).body.cancelled).toBe(true);
    const s = await ended(app, id);
    const after = statuses(s.events).slice(statuses(s.events).indexOf('awaiting-approval') + 1);
    expect(after).toEqual(['cancelling', 'cancelled']);
    expect(s.events.filter((e) => e.kind === 'approval').at(-1)).toMatchObject({ state: 'denied', reason: 'Session cancelled.' });
  });
});

describe('a runtime that does not answer a cancel', () => {
  it('still ends as cancelled after the grace period, says the stop was not confirmed, and drops what arrives later', async () => {
    let lateEmit: (() => void) | null = null;
    const deaf = scriptedProvider('deaf', (ctx) => new Promise<void>(() => {
      ctx.emit({ kind: 'init', providerSessionId: 'deaf-1' });
      lateEmit = () => ctx.emit({ kind: 'text', text: 'still talking' });
    }));
    const app = makeApp({ ACC_CANCEL_GRACE_MS: '150' }, [deaf]);
    const projectId = await register(app, repo());
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'deaf', prompt: 'hang' } })).body.session.id;
    await waitFor(async () => (await session(app, id)).session.status === 'running');
    expect((await app.json<{ cancelled: boolean }>(`/api/sessions/${id}/cancel`, { method: 'POST' })).body.cancelled).toBe(true);
    const s = await ended(app, id);
    expect(s.status).toBe('cancelled');
    expect(s.events.at(-1)).toMatchObject({ kind: 'status', status: 'cancelled', message: expect.stringMatching(/did not confirm that it stopped/) });
    lateEmit!();
    expect((await session(app, id)).session.events).toHaveLength(s.events.length);
    expect(app.sessions.activeCount()).toBe(0);
  });
});

describe('a runtime that answers a cancel with an interrupted result', () => {
  it('ends as cancelled and confirmed, not failed', async () => {
    const interrupted = scriptedProvider('interrupted', (ctx) => new Promise<void>((resolve) => {
      ctx.emit({ kind: 'init', providerSessionId: 'int-1' });
      ctx.signal.addEventListener('abort', () => { ctx.emit({ kind: 'result', ok: false, subtype: 'error_during_execution' }); resolve(); }, { once: true });
    }));
    const app = makeApp({}, [interrupted]);
    const projectId = await register(app, repo());
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'interrupted', prompt: 'stop me' } })).body.session.id;
    await waitFor(async () => (await session(app, id)).session.status === 'running');
    await app.json(`/api/sessions/${id}/cancel`, { method: 'POST' });
    const s = await ended(app, id);
    expect(s.status).toBe('cancelled');
    expect(s.events.at(-1)).toMatchObject({ kind: 'status', status: 'cancelled', stop: 'confirmed' });
  });
});

describe('scenario E: two projects with sessions running at the same time', () => {
  it('keeps every event, list and count with the project it belongs to', async () => {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { release = resolve; });
    const slow = scriptedProvider('slow', async (ctx) => {
      ctx.emit({ kind: 'init', providerSessionId: `slow-${path.basename(ctx.root)}` });
      await ready;
      for (let i = 0; i < 5; i++) ctx.emit({ kind: 'text', text: `${ctx.root} #${i}` });
      done(ctx);
    });
    const app = makeApp({}, [slow]);
    const [rootA, rootB] = [repo(), repo()];
    const [a, b] = [await register(app, rootA), await register(app, rootB)];
    const start = (projectId: string) => app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'slow', prompt: 'work' } });
    const [sa, sb] = await Promise.all([start(a), start(b), start(a)].map((p) => p.then((r) => r.body.session.id)));
    try {
      const counts = (await app.json<{ projects: { id: string; activeSessions: number }[] }>('/api/projects')).body.projects;
      expect(counts.find((p) => p.id === a)!.activeSessions).toBe(2);
      expect(counts.find((p) => p.id === b)!.activeSessions).toBe(1);
    } finally {
      release();
    }
    for (const [id, root] of [[sa, rootA], [sb, rootB]] as const) {
      const s = await ended(app, id);
      const texts = s.events.flatMap((e) => (e.kind === 'text' ? [e.text] : []));
      expect(texts).toHaveLength(5);
      expect(texts.every((t) => t.startsWith(root))).toBe(true);
    }
    const listA = (await app.json<SessionsResponse>(`/api/sessions?projectId=${a}`)).body.sessions;
    const listB = (await app.json<SessionsResponse>(`/api/sessions?projectId=${b}`)).body.sessions;
    expect(listA.map((s) => s.projectId)).toEqual([a, a]);
    expect(listB.map((s) => s.root)).toEqual([rootB]);
  });
});

describe('scenario D: harness output that changes shape', () => {
  // A stand-in workflow.ps1 that prints whatever report.json holds, so the bridge sees exactly the shape under test.
  function fakeHarness(): string {
    const root = repo();
    fs.mkdirSync(path.join(root, '.claude/scripts/workflow'), { recursive: true });
    fs.mkdirSync(path.join(root, '.agents/harness'), { recursive: true });
    fs.writeFileSync(path.join(root, '.agents/harness/scopes.json'), '{}');
    fs.writeFileSync(path.join(root, '.claude/scripts/workflow/workflow.ps1'), "Get-Content -Raw -Encoding utf8 (Join-Path $PSScriptRoot '../../../report.json')\nexit 0\n");
    git(root, 'add', '-A');
    return root;
  }
  const valid = {
    repository: 'r', generated: 'now', branch: 'main', head: 'abc', kit: 'test',
    doctor: { passed: true, errors: [], warnings: [], checked: {} },
    tasks: [{ id: 'S-001/T-001', title: 'شكل جديد', state: 'review', owner: 'a', evidence: { status: 'fresh', when: null, recorded: null, current: null }, tokens: null, budget: null }],
    handoff: [], verification: null, knowledge: { files: 1, lines: 1, unreachable: [], largest: [], maxLines: null }, hooks: [],
  };

  it('shows a report with extra fields, then keeps it when the next report is invalid and says why', async () => {
    const root = fakeHarness();
    const app = makeApp();
    const id = await register(app, root);
    fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify({ ...valid, addedLater: [1, 2, 3], tasks: [{ ...valid.tasks[0], risk: 'low' }] }));
    const first = await app.json<OverviewResponse>(`/api/projects/${id}/report`, { method: 'POST' });
    expect(first.status).toBe(200);
    expect(first.body.reportError).toBeNull();
    expect(first.body.statuses.doctor).toBe('verified');
    expect(first.body.report?.tasks[0].title).toBe('شكل جديد');

    fs.writeFileSync(path.join(root, 'report.json'), JSON.stringify({ ...valid, doctor: { passed: 'definitely' } }));
    const second = await app.json<OverviewResponse>(`/api/projects/${id}/report`, { method: 'POST' });
    expect(second.status).toBe(200);
    expect(second.body.reportError).toMatch(/does not understand: doctor\.passed/);
    expect(second.body.report?.tasks[0].title).toBe('شكل جديد');
    expect(second.body.reportAt).toBe(first.body.reportAt);

    fs.writeFileSync(path.join(root, 'report.json'), 'not json at all');
    const third = await app.json<OverviewResponse>(`/api/projects/${id}/report`, { method: 'POST' });
    expect(third.body.reportError).toMatch(/printed no JSON/);
    expect(third.body.statuses.doctor).toBe('verified');
  });
});
