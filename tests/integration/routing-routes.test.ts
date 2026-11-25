import { describe, expect, it } from 'vitest';
import type { AutoResponse, Project, RoutingCompileResponse, RoutingDecideResponse, RoutingReport, SessionResponse } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { plainRepo } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';
import { FULL } from '../support/routing.ts';

const quick = scriptedProvider('claude', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: 'quick-1' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});
const setup = (env: Record<string, string> = {}) => {
  const app = makeApp(env, [quick]);
  app.services.routerDeps.choices = async () => FULL;
  return app;
};
const register = async (app: ReturnType<typeof setup>) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: plainRepo('routing', `p${Math.random().toString(36).slice(2, 8)}`) } })).body.project;
const start = (app: ReturnType<typeof setup>, projectId: string, extra: Record<string, unknown> = {}) => app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider: 'claude', prompt: 'what does the parser do?', ...extra } });
const auto = (app: ReturnType<typeof setup>, projectId: string, prompt = 'what does the parser do?') => app.json<AutoResponse>('/api/agents/auto', { method: 'POST', body: { projectId, prompt } });

describe('chat, routing on', () => {
  it('names a model in Auto and carries the decision with its reason, estimate and skipped candidates', async () => {
    const app = setup();
    const p = await register(app);
    const { body } = await auto(app, p.id);
    expect(body.decision.agentId).toBe('claude:haiku');
    expect(body.decision.routing).toMatchObject({ mode: 'on', chosen: { model: 'claude-haiku-5-5', tier: 'light' }, read: { kind: 'question' } });
    expect(body.decision.routing!.reason).toMatch(/question work/);
    expect(body.decision.routing!.estimate.usd).toBeGreaterThan(0);
  });

  it('stamps a start taken from the pick, marks another agent as overridden, and takes a decision once', async () => {
    const app = setup();
    const p = await register(app);
    const id = (await auto(app, p.id)).body.decision.routing!.id;
    const first = await start(app, p.id, { decisionId: id });
    expect(first.body.session.routing).toMatchObject({ decisionId: id, picked: 'claude:haiku', chosen: 'claude', overridden: true, source: 'chat', kind: 'question' });
    expect(app.services.audit.snapshot({ area: 'sessions' }).rows.some((r) => r.action === 'routing choice overridden')).toBe(true);
    const again = await start(app, p.id, { decisionId: id });
    expect(again.body.session.routing?.decisionId).not.toBe(id);
  });

  it('records a pick by hand as a pin, with what routing would have used', async () => {
    const app = setup();
    const p = await register(app);
    const { body } = await start(app, p.id);
    expect(body.session.routing).toMatchObject({ mode: 'on', chosen: 'claude', overridden: true });
  });

  it('writes no request text into the session stamp or the audit', async () => {
    const app = setup();
    const p = await register(app);
    const marker = 'ZEBRA-MARKER-4412';
    const { body } = await start(app, p.id, { prompt: `what is ${marker}?` });
    expect(JSON.stringify(body.session.routing)).not.toContain(marker);
    expect(JSON.stringify(app.services.audit.snapshot({ area: 'sessions' }).rows.filter((r) => r.action.startsWith('routing')))).not.toContain(marker);
  });

  it('falls back to the legacy pick when no agent lists a named model', async () => {
    const app = makeApp({}, [quick]);
    const p = await register(app as never);
    const { body } = await auto(app as never, p.id);
    expect(body.decision.agentId).toBe('claude');
  });
});

describe('routing off', () => {
  it('is today: no routing in Auto and no stamp on the session', async () => {
    const app = setup({ ACC_ROUTING_MODE: 'off' });
    const p = await register(app);
    const { body } = await auto(app, p.id);
    expect(body.decision.routing).toBeUndefined();
    expect(body.decision.agentId).toBe('claude');
    expect((await start(app, p.id)).body.session.routing).toBeUndefined();
  });

  it('is off for one project that says so', async () => {
    const app = setup();
    const p = await register(app);
    await app.json(`/api/routing/policy/projects/${p.id}`, { method: 'PUT', body: { patch: { mode: 'off' } } });
    expect((await auto(app, p.id)).body.decision.routing).toBeUndefined();
  });
});

describe('the routing routes', () => {
  it('decides a test request and starts nothing', async () => {
    const app = setup();
    const p = await register(app);
    const { status, body } = await app.json<RoutingDecideResponse>('/api/routing/decide', { method: 'POST', body: { projectId: p.id, text: 'change the login', kind: 'change' } });
    expect(status).toBe(200);
    expect(body.decision.chosen?.tier).toBe('standard');
    expect(app.sessions.list(p.id)).toHaveLength(0);
  });

  it('refuses a session token on every change, and writes an audit row on success', async () => {
    const app = setup();
    const p = await register(app);
    const token = app.sessions.tokens.issue({ sessionId: 's1', projectId: p.id });
    for (const [method, path, body] of [['PUT', '/api/routing/policy/settings', { patch: {} }], ['DELETE', '/api/routing/policy/settings', undefined], ['PUT', '/api/models/catalog/anthropic/claude-haiku-5-5', { tier: 'strong' }], ['POST', '/api/routing/decide', { projectId: p.id, text: 'x' }]] as const) {
      expect((await app.request(path, { method, token, ...(body ? { body } : {}) })).status).toBe(403);
    }
    const ok = await app.json('/api/routing/policy/settings', { method: 'PUT', body: { patch: { table: { question: { S: 'standard' } } } } });
    expect(ok.status).toBe(200);
    expect(app.services.audit.snapshot({ area: 'agents' }).rows.some((r) => r.action === 'routing policy changed')).toBe(true);
  });

  it('answers 422 with the rule that failed, and asks to confirm a loosened rule', async () => {
    const app = setup();
    const below = await app.json<{ rule: string }>('/api/routing/policy/settings', { method: 'PUT', body: { patch: { table: { plan: { S: 'light' } } } } });
    expect(below.status).toBe(422);
    expect(below.body.rule).toBe('V2');
    const patch = { rules: [{ id: 'done-gate', on: false }] };
    expect((await app.json<{ rule: string }>('/api/routing/policy/settings', { method: 'PUT', body: { patch } })).body.rule).toBe('loosen');
    const done = await app.json('/api/routing/policy/settings', { method: 'PUT', body: { patch, confirm: true } });
    expect(done.status).toBe(200);
    expect(app.services.audit.snapshot({ area: 'agents' }).rows.some((r) => r.action === 'routing policy loosened')).toBe(true);
  });

  it('edits a catalog entry for the person and a model then holds the tier', async () => {
    const app = setup();
    const done = await app.json<{ entry: { tier: string } }>('/api/models/catalog/anthropic/claude-haiku-5-5', { method: 'PUT', body: { tier: 'standard', price: { inPerM: 1, outPerM: 5 } } });
    expect(done.status).toBe(200);
    expect(done.body.entry.tier).toBe('standard');
    const bad = await app.json('/api/models/catalog/anthropic/claude-haiku-5-5', { method: 'PUT', body: { price: { inPerM: -1 } } });
    expect(bad.status).toBe(422);
  });

  it('reports over the log, with its coverage', async () => {
    const app = setup();
    const p = await register(app);
    await start(app, p.id);
    const r = await app.json<RoutingReport>(`/api/routing/report?projectId=${p.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ projectId: p.id, personUsdPerHour: 50 });
  });
});

describe('starts nobody routed', () => {
  it('leave a stamp with the source, the reading and the tier that ran them', async () => {
    const app = setup();
    const p = await register(app);
    const project = app.registry.require(p.id);
    const schedule = app.sessions.create(project, 'claude', 'summarize the notes', undefined, { scheduleId: 's1', unattended: true, model: 'claude-haiku-5-5' });
    expect(schedule.routing).toMatchObject({ source: 'schedule', kind: 'summary', tier: 'light', picked: null, overridden: false });
    const team = app.sessions.create(project, 'claude', 'fix the login bug', undefined, { parentId: 'lead', teamTaskId: 't1', doneWhen: 'tests pass', model: 'claude-haiku-5-5' });
    expect(team.routing).toMatchObject({ source: 'team-task', kind: 'change', belowFloor: true, tier: 'light' });
    expect(team.routing?.floor).toBe('standard');
  });

  it('leave none when routing is off', async () => {
    const app = setup({ ACC_ROUTING_MODE: 'off' });
    const p = await register(app);
    expect(app.sessions.create(app.registry.require(p.id), 'claude', 'fix it', undefined, { scheduleId: 's1' }).routing).toBeUndefined();
  });
});

describe('instructions compiled into rules', () => {
  const compile = (app: ReturnType<typeof setup>, text: string) => app.json<RoutingCompileResponse & { error?: string }>('/api/routing/instructions/compile', { method: 'POST', body: { text } });

  it('needs a chat model, keeps to the length limit, and only previews until the rules are saved', async () => {
    const app = setup({ ACC_ROUTING_INSTRUCTIONS_MAX_CHARS: '40' });
    app.services.routerDeps.chat = () => null;
    expect((await compile(app, 'questions can be light')).status).toBe(409);
    expect((await compile(app, 'x'.repeat(41))).status).toBe(422);
    app.services.routerDeps.chat = () => ({ id: 'chat-test', complete: async () => JSON.stringify({ rules: [{ when: { kinds: ['question'] }, then: { tier: 'light' } }] }) });
    const r = await compile(app, 'questions can be light');
    expect(r.status).toBe(200);
    expect(r.body.rules[0]).toMatchObject({ text: 'Question work: use light tier', from: 'instructions' });
    expect(app.services.routerDeps.policy.effective().myRules).toEqual([]);
    const saved = await app.json('/api/routing/policy/settings', { method: 'PUT', body: { patch: { instructions: 'questions can be light', myRules: r.body.rules } } });
    expect(saved.status).toBe(200);
    expect(app.services.routerDeps.policy.effective().myRules).toHaveLength(1);
  });
});
