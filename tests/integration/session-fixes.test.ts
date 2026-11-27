import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { InboxResponse, Project, SessionEvent, SessionRecord, SessionResponse, SessionsResponse } from '../../contracts/api.ts';
import { branchWords } from '../../server/src/features/isolation/isolation.ts';
import { askQuestions } from '../../server/src/features/sessions/providers/claude.ts';
import { describeProviderError } from '../../server/src/features/sessions/index.ts';
import { rejectedKeyText } from '../../server/src/features/sessions/manager.ts';
import type { ApprovalDecision, ApprovalDetail, TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { sessionExtras } from '../../server/src/session-context.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { git, plainRepo, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const QUESTIONS = [{ question: 'Which database?', header: 'Database', multiSelect: false, options: [{ label: 'Postgres', description: 'Server' }, { label: 'SQLite', description: 'File' }] }];
const PLAN = '# Plan\n\n1. Add the table\n2. Move the reads';
const got: { decision?: ApprovalDecision; plan?: ApprovalDecision; cost?: number } = {};
let mode: 'ask' | 'plan' | 'cost' = 'ask';

const agent = scriptedProvider('claude', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'x-1' });
  if (mode === 'ask') got.decision = await ctx.requestApproval('AskUserQuestion', 'Which database?', ctx.signal, undefined, { questions: QUESTIONS });
  if (mode === 'plan') got.plan = await ctx.requestApproval('ExitPlanMode', 'plan', ctx.signal, undefined, { plan: PLAN } satisfies ApprovalDetail);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: got.cost ?? 0.25 });
}, { modes: [{ value: 'default', label: 'Default', note: 'Scripted.' }, { value: 'plan', label: 'Plan', note: 'Scripted.' }] });

const of = <K extends SessionEvent['kind']>(r: SessionRecord, kind: K) => r.events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);
const pending = (app: TestApp, id: string) => waitFor(async () => {
  const list = of(app.sessions.get(id)!, 'approval');
  return list.find((e) => e.state === 'pending' && !list.some((x) => x.approvalId === e.approvalId && x.state !== 'pending'));
}, 20_000);
const settled = (app: TestApp, id: string) => waitFor(async () => { const r = app.sessions.get(id)!; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(r.status) && r; }, 20_000);
async function begin(app: TestApp, extra: Record<string, unknown> = {}, root = plainRepo('fixes')) {
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
  const s = await app.json<{ session: SessionRecord }>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'claude', prompt: 'go', ...extra } });
  expect(s.status).toBe(201);
  return { p, root, id: s.body.session.id };
}

describe('a rejected provider key', () => {
  const claude = { descriptor: { name: 'Claude Code' }, signInHint: "Run 'claude' to sign in." } as never;
  const secret = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
  it('says the provider rejected the stored key and where to fix it, without the key', () => {
    const text = describeProviderError(claude, new Error(`401 invalid x-api-key ${secret}`), { launch: { keyProvider: 'anthropic' }, secret });
    expect(text).toMatch(/provider rejected the API key \(provider anthropic, stored key\)/);
    expect(text).toMatch(/Models screen/);
    expect(text).not.toContain(secret);
    expect(text).not.toMatch(/not signed in/);
  });
  it('names the variable for an environment key, and keeps the sign-in message for the CLI login', () => {
    expect(describeProviderError(claude, new Error('401'), { launch: { keyEnv: 'ANTHROPIC_API_KEY' } })).toMatch(/key in ANTHROPIC_API_KEY.*Set ANTHROPIC_API_KEY/);
    expect(describeProviderError(claude, new Error('401'), { launch: {} })).toMatch(/not signed in/);
    expect(describeProviderError(claude, new Error('401'))).toMatch(/not signed in.*claude/);
  });
  it('reads the same rejection when it arrives as a result, and only for a keyed profile', () => {
    expect(rejectedKeyText(claude, `Failed to authenticate. API Error: 401 invalid x-api-key ${secret}`, { launch: { keyProvider: 'anthropic' }, secret })).toMatch(/rejected the API key.*Models screen(?!.*sk-ant)/);
    expect(rejectedKeyText(claude, '401 invalid x-api-key', { launch: {} })).toBeNull();
    expect(rejectedKeyText(claude, 'The build failed', { launch: { keyProvider: 'anthropic' } })).toBeNull();
  });
});

describe('AskUserQuestion', () => {
  it('reads its questions from the tool input', () => {
    expect(askQuestions({ questions: [{ question: 'Q?', header: 'H', multiSelect: true, options: [{ label: 'A', description: 'a' }, { label: 'B' }] }] })).toEqual([{ question: 'Q?', header: 'H', multiSelect: true, options: [{ label: 'A', description: 'a' }, { label: 'B' }] }]);
    expect(askQuestions({ questions: 'nope' })).toBeUndefined();
  });

  it('is shown with its options, answered through the API, and the runtime receives the answers', async () => {
    mode = 'ask';
    delete got.decision;
    const app = makeApp({}, [agent]);
    const { id } = await begin(app);
    const ask = await pending(app, id);
    expect(ask).toMatchObject({ tool: 'AskUserQuestion', questions: QUESTIONS });

    const box = (await app.json<InboxResponse>('/api/inbox')).body.items.filter((i) => i.kind === 'approval');
    expect(box).toEqual([expect.objectContaining({ detail: 'The agent asks: Which database?', action: null, also: [expect.objectContaining({ label: 'Postgres', body: { decision: 'allow', answers: { 'Which database?': 'Postgres' } } }), expect.objectContaining({ label: 'SQLite' })] })]);

    const route = `/api/sessions/${id}/approvals/${ask.approvalId}`;
    expect((await app.json(route, { method: 'POST', body: { decision: 'allow' } })).status).toBe(400);
    expect((await app.json(route, { method: 'POST', body: { decision: 'allow', answers: { 'Which database?': '  ' } } })).status).toBe(400);
    expect((await app.json(route, { method: 'POST', body: { decision: 'allow', answers: { 'Which database?': 'Something else, with free text' } } })).status).toBe(200);
    await settled(app, id);
    expect(got.decision).toMatchObject({ allow: true, answers: { 'Which database?': 'Something else, with free text' } });
    expect(of(app.sessions.get(id)!, 'approval').at(-1)).toMatchObject({ state: 'allowed', answers: { 'Which database?': 'Something else, with free text' } });
  });

  it('is never allowed by a tier policy, and a skip is a denial', async () => {
    mode = 'ask';
    delete got.decision;
    const app = makeApp({}, [agent]);
    const { p, id } = await begin(app);
    await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { read: 'allow-logged' } } });
    const ask = await pending(app, id);
    expect((await app.json(`/api/sessions/${id}/approvals/${ask.approvalId}`, { method: 'POST', body: { decision: 'deny' } })).status).toBe(200);
    await settled(app, id);
    expect((got as { decision?: ApprovalDecision }).decision?.allow).toBe(false);
  });
});

describe('a plan from plan mode', () => {
  it('is kept in the data folder, served through the session, and leaves the project untouched, also when the person keeps planning', async () => {
    mode = 'plan';
    delete got.plan;
    const app = makeApp({}, [agent]);
    const { p, root, id } = await begin(app, { mode: 'plan' });
    expect(git(root, 'status', '--porcelain').trim()).toBe('');
    const ask = await pending(app, id);
    expect(ask).toMatchObject({ tool: 'ExitPlanMode', plan: PLAN, planFile: `${id}-plan-1.md` });
    const kept = path.join(app.config.dataDir, 'plans', p.id, ask.planFile!);
    expect(fs.readFileSync(kept, 'utf8')).toContain('2. Move the reads');
    expect(git(root, 'status', '--porcelain').trim()).toBe('');

    expect((await app.json(`/api/sessions/${id}/approvals/${ask.approvalId}`, { method: 'POST', body: { decision: 'deny' } })).status).toBe(200);
    await settled(app, id);
    expect(got.plan).toMatchObject({ allow: false, reason: expect.stringMatching(/more planning/) });
    expect(of(app.sessions.get(id)!, 'approval').at(-1)).toMatchObject({ state: 'denied', plan: PLAN });
    expect(git(root, 'status', '--porcelain').trim()).toBe('');

    expect((await app.json(`/api/sessions/${id}/plans`)).body).toEqual({ plans: [{ n: 1, at: expect.any(String), state: 'denied' }] });
    expect((await app.json(`/api/sessions/${id}/plans/1`)).body).toEqual({ n: 1, text: expect.stringContaining('1. Add the table') });
    expect((await app.json(`/api/sessions/${id}/plans/2`)).status).toBe(404);
  });

  it('is kept as well when the person approves it', async () => {
    mode = 'plan';
    const app = makeApp({}, [agent]);
    const { p, id } = await begin(app, { mode: 'plan' });
    const ask = await pending(app, id);
    app.sessions.decide(id, ask.approvalId, 'allow');
    await settled(app, id);
    expect(fs.existsSync(path.join(app.config.dataDir, 'plans', p.id, ask.planFile!))).toBe(true);
  });
});

describe('branch names for separate copies', () => {
  it('cut on a word boundary at the configured length', () => {
    expect(branchWords('Orders UI fixes. Reply with only your work and nothing else', 40)).toBe('orders-ui-fixes-reply-with-only-your');
    expect(branchWords('Orders UI fixes', 40)).toBe('orders-ui-fixes');
    expect(branchWords('Orders UI fixes', 6)).toBe('orders');
    expect(branchWords('supercalifragilistic', 5)).toBe('super');
    expect(branchWords('', 40)).toBe('');
  });

  it('come from the session title when one is given', async () => {
    mode = 'cost';
    const worktrees = path.join(tempDir('fixes-wt'), 'copies');
    const app = makeApp({ ACC_ISOLATION_DIR: worktrees, ACC_ISOLATION_SLUG_CHARS: '20' }, [agent]);
    const repo = plainRepo('fixes-branch');
    const { id } = await begin(app, { isolate: true, title: 'Orders UI fixes and polish', prompt: 'Reply with only your work, please' }, repo);
    await settled(app, id);
    const branch = git(repo, 'branch', '--list', 'erza/*', '--format=%(refname:short)').trim();
    expect(branch).toBe(`erza/${id.slice(0, 8)}-orders-ui-fixes-and`);
    expect(app.sessions.get(id)!.title).toBe('Orders UI fixes and polish');
  });
});

describe('a session read through the API', () => {
  it('carries its own spend, as the list does', async () => {
    mode = 'cost';
    got.cost = 0.4;
    const app = makeApp({}, [agent]);
    const { id } = await begin(app);
    await settled(app, id);
    const one = (await app.json<SessionResponse>(`/api/sessions/${id}`)).body;
    expect(one.session.costUsd).toBeCloseTo(0.4);
    expect(one.taskSpend).toMatchObject({ sessions: 1 });
    expect((await app.json<SessionsResponse>('/api/sessions')).body.sessions.find((s) => s.id === id)?.costUsd).toBeCloseTo(0.4);
    delete got.cost;
  });
});

describe('the reply language rule in what a session is told', () => {
  it('says the request language wins unless the preference names that kind of output', async () => {
    const app = makeApp();
    const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Lang' } })).body.project;
    const told = async () => (await sessionExtras({ ...app.services })(app.services.registry.require(p.id), null)).preamble ?? '';
    expect(await told()).not.toContain('language of the person');
    const dir = path.join(app.config.memoryDir, 'entries');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'arabic.md'), '---\nkind: preference\n---\nArabic reports please\n');
    const text = await told();
    expect(text).toContain('Arabic reports please');
    expect(text).toMatch(/Reply in the language of the person's request\. A remembered preference about language applies only to the kind of output it names/);
    expect(text.indexOf('Arabic reports please')).toBeLessThan(text.indexOf('Reply in the language'));
  });
});
