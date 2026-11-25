import { describe, expect, it } from 'vitest';
import type { Project, SessionEvent, SessionResponse } from '../../contracts/api.ts';
import { OwnerAuthoriser, type Actor } from '../../server/src/features/access/index.ts';
import type { ApprovalDecision, TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { routeAccess } from '../../server/src/route-access.ts';
import { sessionMayCall } from '../../server/src/shared/session-tokens.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const PINNED = [
  'POST /api/executor/:sessionId/edit', 'POST /api/executor/:sessionId/run', 'POST /api/executor/:sessionId/write', 'POST /api/executor/mcp-check', 'POST /api/mcp-bridge/:connection',
  ...['file-outline', 'impact', 'knowledge-search', 'memory-recall', 'ocr', 'related-files', 'transcribe', 'graph-find', 'graph-neighbours', 'graph-overview', 'graph-path',
    'session-search', 'record-decision', 'personal/conversations', 'personal/everything', 'personal/handoff', 'personal/knowledge-search', 'personal/projects',
    'team/ask', 'team/cancel', 'team/delegate', 'team/list', 'team/result', 'team/status', 'actions/list', 'actions/call', 'browser/:verb'].map((t) => `POST /api/projects/:id/tools/${t}`),
].sort();

const SCOPE = { sessionId: 's1', projectId: 'p1', mcp: ['x'] };
const concrete = (path: string) => path.replace(/:id\b/, SCOPE.projectId).replace(/:sessionId\b/, SCOPE.sessionId).replace(/:\w+/g, 'x').replace(/\*/g, 'x');
const authoriser = new OwnerAuthoriser();
const agent: Actor = { id: 's1', kind: 'agent', instance: 'local' };
const REFUSAL = /A session token does not allow this call|A session may not|declares no action|Not signed in/;

const app = makeApp({ ACC_EXECUTOR_UNATTENDED: '1', ACC_TRIAL: '1', ACC_MCP_PROXY: '1' });
const token = app.sessions.tokens.issue(SCOPE);
const call = (method: string, path: string, body: unknown = {}, as: string | null = token) => app.request(path, { method, body: ['GET', 'HEAD'].includes(method) ? undefined : body, token: as });

describe('what an agent token can reach', () => {
  it('is exactly the 32 pinned routes, by the action table', () => {
    const granted = Object.entries(routeAccess).filter(([, a]) => a !== 'public' && authoriser.can(agent, a.action).allow).map(([k]) => k).sort();
    expect(PINNED).toHaveLength(32);
    expect(granted).toEqual(PINNED);
  });

  it('is the same set by the path check and by the action table', async () => {
    const body = JSON.stringify({ leadId: SCOPE.sessionId, sessionId: SCOPE.sessionId, projectId: SCOPE.projectId });
    for (const [key, access] of Object.entries(routeAccess)) {
      if (access === 'public') continue;
      const [method, path] = key.split(' ') as [string, string];
      const byPath = await sessionMayCall(SCOPE, method, concrete(path), async () => body);
      expect(byPath, key).toBe(PINNED.includes(key));
      expect(authoriser.can(agent, access.action).allow, key).toBe(byPath);
    }
  });

  it('is refused on every other route the bridge registers', async () => {
    const routes = app.hono.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`).filter((k) => routeAccess[k] !== 'public' && !PINNED.includes(k));
    expect(routes.length).toBeGreaterThan(250);
    for (const key of routes) {
      const [method, path] = key.split(' ') as [string, string];
      const res = await call(method, concrete(path));
      expect(res.status, key).toBe(path.startsWith('/api/') ? 403 : 401);
      expect(((await res.json()) as { error: string }).error, key).toMatch(REFUSAL);
    }
  }, 120_000);
});

describe('named attacks with an agent token', () => {
  const p = '/api/projects/p1';
  const attacks: [string, string, unknown?][] = [
    ['PUT', '/api/settings', { ACC_DATA_GUARD: '0' }], ['PUT', '/api/settings/ACC_DATA_GUARD', { value: '0' }], ['DELETE', '/api/settings/ACC_DATA_GUARD'], ['GET', '/api/settings'],
    ['POST', `${p}/command-rules`, { pattern: 'rm' }], ['DELETE', `${p}/command-rules`, { pattern: 'rm' }],
    ...['approvalPolicy', 'trustedScripts', 'fullAccess', 'runUnreadable', 'keepRuntimeMcp'].map((k): [string, string, unknown] => ['PATCH', p, { [k]: true }]),
    ['PUT', `${p}/limits`, {}], ['PUT', `${p}/mcp/c1/tools/t1`, { rule: 'allow' }],
    ['POST', '/api/mcp/connections/c1/trust', {}], ['POST', '/api/mcp/connections/c1/token', {}],
    ['POST', '/api/pairing', {}], ['POST', '/api/pairing/device', {}],
    ['POST', '/api/sessions', { projectId: 'p1', provider: 'x', prompt: 'go', confirmDangerous: true }], ['POST', '/api/sessions/s1/continue', { prompt: 'go' }],
    ['POST', '/api/lifecycle/restart', {}], ['PUT', '/api/approval-channels/telegram/token', { token: 'x' }],
    ['POST', '/api/workflows/w1/versions/v1/approve', {}], ['PUT', '/api/personas/x1/placement', {}], ['PUT', `${p}/runs/study`, { on: false }],
  ];
  it.each(attacks)('%s %s is refused', async (method, path, body) => {
    expect((await call(method, path, body)).status).toBe(403);
  });
});

type Approval = Extract<SessionEvent, { kind: 'approval' }>;
const outcomes: string[] = [];
const runner = scriptedProvider('runner', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'runner-1' });
  const d: ApprovalDecision = await ctx.requestApproval('Bash', 'npm test', ctx.signal, undefined, { command: 'npm test' });
  outcomes.push(d.allow ? 'allow' : 'deny');
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});
const approvalsOf = (t: TestApp, id: string) => t.sessions.get(id)!.events.filter((e): e is Approval => e.kind === 'approval');
const pendingOf = (t: TestApp, id: string) => waitFor(async () => { const l = approvalsOf(t, id); return l.find((e) => e.state === 'pending' && !l.some((x) => x.approvalId === e.approvalId && x.state !== 'pending')); }, 20_000);
const begin = async (t: TestApp) => {
  const project = (await t.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
  const id = (await t.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'runner', prompt: 'go' } })).body.session.id;
  return { project, id, asked: await pendingOf(t, id) };
};
const decide = (t: TestApp, id: string, approvalId: string, decision: string, as?: string | null) => t.request(`/api/sessions/${id}/approvals/${approvalId}`, { method: 'POST', body: { decision }, ...(as === undefined ? {} : { token: as }) });
const stillPending = (t: TestApp, id: string, approvalId: string) => approvalsOf(t, id).filter((e) => e.approvalId === approvalId).every((e) => e.state === 'pending');

describe('an agent cannot approve its own approval', () => {
  it('is refused for every decision, and the owner can still allow it', async () => {
    const t = makeApp({}, [runner]);
    const { project, id, asked } = await begin(t);
    const own = t.sessions.tokens.issue({ sessionId: id, projectId: project.id });
    for (const decision of ['allow', 'allow-session', 'allow-always', 'deny']) {
      expect((await decide(t, id, asked.approvalId, decision, own)).status, decision).toBe(403);
      expect(stillPending(t, id, asked.approvalId), decision).toBe(true);
    }
    const cookie = (await t.request(`/pair?code=${t.services.auth.issueCode().code}`, { token: null })).headers.get('set-cookie')!.split(';')[0]!;
    const owner = await t.request(`/api/sessions/${id}/approvals/${asked.approvalId}`, { method: 'POST', token: null, body: { decision: 'allow' }, headers: { cookie, 'sec-fetch-site': 'same-origin' } });
    expect(owner.status).toBe(200);
    await waitFor(async () => outcomes.at(-1) === 'allow', 20_000);
  });

  it('is refused for a token of another session of the same project', async () => {
    const t = makeApp({}, [runner]);
    const { project, id, asked } = await begin(t);
    const other = t.sessions.tokens.issue({ sessionId: 'someone-else', projectId: project.id });
    expect((await decide(t, id, asked.approvalId, 'allow', other)).status).toBe(403);
    expect(stillPending(t, id, asked.approvalId)).toBe(true);
    t.sessions.decide(id, asked.approvalId, 'deny');
  });

  it('and the token file cannot approve it either', async () => {
    const t = makeApp({ ACC_CLI_FULL: '0' }, [runner]);
    const { id, asked } = await begin(t);
    for (const decision of ['allow', 'allow-session', 'allow-always', 'deny']) {
      expect((await decide(t, id, asked.approvalId, decision, t.token)).status, decision).toBe(403);
      expect(stillPending(t, id, asked.approvalId), decision).toBe(true);
    }
    t.sessions.decide(id, asked.approvalId, 'deny');
  });

  it('and the token file cannot mint a pairing code', async () => {
    const opened: string[] = [];
    const t = makeApp({ ACC_CLI_FULL: '0' }, undefined, undefined, { openBrowser: (url) => opened.push(url) });
    const r = await t.request('/api/pairing', { method: 'POST', body: {}, token: t.token });
    expect(r.status).toBe(200);
    expect(await r.json()).not.toHaveProperty('code');
    expect(opened).toHaveLength(1);
    expect((await t.request('/api/pairing/device', { method: 'POST', body: {}, token: t.token })).status).toBe(403);
  });
});

describe('the first refusal of a turn is audited', () => {
  it('leaves one row per token, with the method and path and no body', async () => {
    const t = makeApp();
    const mine = t.sessions.tokens.issue({ sessionId: 's9', projectId: 'p9' });
    const secret = 'hunter2-body-text';
    for (const body of [{ value: secret }, { value: secret }]) expect((await t.request('/api/settings/ACC_DATA_GUARD', { method: 'PUT', body, token: mine })).status).toBe(403);
    const rows = () => t.services.audit.snapshot({ area: 'access' }).rows.filter((r) => r.action === 'session token refused');
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ actor: 'agent', sessionId: 's9', projectId: 'p9', detail: 'PUT /api/settings/ACC_DATA_GUARD', outcome: 'denied' });
    expect(JSON.stringify(rows())).not.toContain(secret);
    const next = t.sessions.tokens.issue({ sessionId: 's9', projectId: 'p9' });
    await t.request('/api/settings', { token: next });
    expect(rows()).toHaveLength(2);
  });
});
