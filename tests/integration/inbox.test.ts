import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { InboxItem, InboxResponse, Project, RunEntry, SessionEvent, SessionResponse, SessionSummary, SkillMergeDraft } from '../../contracts/api.ts';
import { collectInbox } from '../../server/src/features/inbox/inbox.ts';
import { approvals, skillTrouble, unreviewedProjects } from '../../server/src/features/inbox/sources.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const HOST = 'mybox.tail1234.ts.net';
const finish = (ctx: TurnContext) => ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'done' });
const providers = [
  scriptedProvider('failing', async () => { throw new Error('model overloaded'); }),
  scriptedProvider('asking', async (ctx) => { await ctx.requestApproval('Write', 'a.txt', ctx.signal); finish(ctx); }),
  scriptedProvider('writing', async (ctx) => { fs.writeFileSync(path.join(ctx.root, 'new.txt'), 'hello'); finish(ctx); }),
];

const inbox = async (app: TestApp) => (await app.json<InboxResponse>('/api/inbox')).body;
const register = async (app: TestApp, root: string) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root } })).body.project;
const start = async (app: TestApp, projectId: string, provider: string, prompt: string, extra: Record<string, unknown> = {}) =>
  (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId, provider, prompt, ...extra } })).body.session.id;
const settled = (app: TestApp, id: string) => waitFor(async () => !app.sessions.isActive(id));

async function populated(env: Record<string, string> = {}) {
  const app = makeApp({ ACC_ISOLATION_DIR: path.join(tempDir('inbox-wt'), 'copies'), ...env }, providers);
  const project = await register(app, plainRepo('inbox'));
  const kitRepo = plainRepo('inbox-kit');
  fs.mkdirSync(path.join(kitRepo, '.claude/scripts/workflow'), { recursive: true });
  fs.writeFileSync(path.join(kitRepo, '.claude/scripts/workflow/workflow.ps1'), '');
  const kitProject = await register(app, kitRepo);

  const failed = await start(app, project.id, 'failing', 'Summarise the quarter');
  await settled(app, failed);
  const copied = await start(app, project.id, 'writing', 'Tidy the readme', { isolate: true });
  await settled(app, copied);
  const asking = await start(app, project.id, 'asking', 'Needs a yes');
  await waitFor(async () => app.sessions.list().find((s) => s.id === asking)?.pendingApprovals === 1);

  const now = new Date().toISOString();
  app.services.proposals.add([{ id: 'p1', kind: 'preference', text: 'أفضّل الإجابات القصيرة', projectId: null, sessionId: failed, sessionTitle: 'Summarise the quarter', source: 'rule', confidence: 1, createdAt: now }]);
  app.services.merges.put({ id: '00000000-0000-4000-8000-000000000001', name: 'weekly-report', description: 'Use when writing the weekly report.', body: '---\nname: weekly-report\n---\n', rationale: '', kept: [], dropped: [], sources: [{ id: 'a', name: 'notes', path: 'x' }, { id: 'b', name: 'report', path: 'y' }], model: 'm', createdAt: now });
  const store = app.services.schedules.store;
  const off = store.add({ projectId: project.id, title: 'Morning brief', prompt: 'x', providerId: 'writing', mode: 'default', cadence: { kind: 'interval', hours: 4 }, enabled: false, connections: [], timeZone: 'UTC' });
  store.update(off.id, { consecutiveFailures: 5, disabledReason: '5 runs failed in a row.' });
  const ran = store.add({ projectId: project.id, title: 'Evening digest', prompt: 'x', providerId: 'writing', mode: 'default', cadence: { kind: 'interval', hours: 4 }, enabled: true, connections: [], timeZone: 'UTC' });
  store.log(ran.id, { scheduleId: ran.id, sessionId: failed, startedAt: now, endedAt: now, outcome: 'passed', summary: 'Three new orders.' });

  return { app, project, kitProject, failed, copied, asking };
}

const one = (items: InboxItem[], kind: string) => items.filter((i) => i.kind === kind);

describe('the inbox', () => {
  it('lists every kind of waiting thing, decisions first and then newest first, each with one way to settle it', async () => {
    const { app, project, kitProject, failed, copied, asking } = await populated();
    const box = await inbox(app);
    expect(box.unavailable).toEqual([]);
    const rest = box.items.filter((i) => i.kind !== 'approval');
    expect(box.items.slice(0, box.items.length - rest.length).every((i) => i.kind === 'approval')).toBe(true);
    expect(rest.map((i) => i.since)).toEqual(rest.map((i) => i.since).sort().reverse());

    expect(one(box.items, 'approval')).toEqual([expect.objectContaining({ id: expect.stringMatching(`^approval:${asking}:`), title: 'Needs a yes', detail: 'The agent wants to change files: a.txt', open: expect.objectContaining({ view: 'sessions', sessionId: asking }), action: expect.objectContaining({ label: 'Allow', path: expect.stringMatching(`^/api/sessions/${asking}/approvals/`), body: { decision: 'allow' } }), dismiss: expect.objectContaining({ label: 'Deny', body: { decision: 'deny' } }) })]);
    expect(one(box.items, 'session')).toEqual([expect.objectContaining({ projectId: project.id, tone: 'bad', detail: expect.stringContaining('model overloaded'), open: expect.objectContaining({ sessionId: failed }) })]);
    expect(one(box.items, 'memory')).toEqual([expect.objectContaining({ title: 'أفضّل الإجابات القصيرة', action: expect.objectContaining({ path: '/api/memory/proposed/p1/accept' }), dismiss: expect.objectContaining({ path: '/api/memory/proposed/p1/reject' }) })]);
    expect(one(box.items, 'skill')).toEqual([expect.objectContaining({ title: 'weekly-report', detail: expect.stringContaining('“notes” and “report”'), open: expect.objectContaining({ view: 'inbox' }) })]);
    expect(one(box.items, 'schedule').map((i) => i.title).sort()).toEqual(['“Evening digest” has a result for you', '“Morning brief” switched itself off']);
    expect(one(box.items, 'health')).toEqual(expect.arrayContaining([expect.objectContaining({ projectId: kitProject.id, title: 'Safety checks are off for Claude Code', open: expect.objectContaining({ view: 'kit' }) })]));
    expect(one(box.items, 'copy')).toEqual([expect.objectContaining({ id: `copy:${copied}`, open: expect.objectContaining({ sessionId: copied }) })]);
    expect(box.counts).toMatchObject({ approval: 1, session: 1, memory: 1, skill: 1, schedule: 2, copy: 1 });
    expect(box.total).toBe(box.items.length);

    // Accepting the memory through the action the item names takes it off the list.
    const memory = one(box.items, 'memory')[0];
    expect((await app.request(memory.action!.path, { method: memory.action!.method })).status).toBe(200);
    expect(one((await inbox(app)).items, 'memory')).toEqual([]);

    await app.request(`/api/sessions/${asking}/cancel`, { method: 'POST' });
    await settled(app, asking);
  });

  it('answers an approval through the session route, once, and only for the tiers allowed here', async () => {
    const { app, asking } = await populated();
    const item = one((await inbox(app)).items, 'approval')[0];
    const answer = () => app.request(item.action!.path, { method: item.action!.method, body: item.action!.body });
    expect((await answer()).status).toBe(200);
    await settled(app, asking);
    expect(app.sessions.get(asking)?.events.filter((e) => e.kind === 'approval').at(-1)).toMatchObject({ state: 'allowed', reason: 'Allowed in ERZA.' });
    expect(one((await inbox(app)).items, 'approval')).toEqual([]);
    // The route itself refuses an answer to a request that is no longer open.
    expect((await answer()).status).toBe(409);

    const strict = await populated({ ACC_INBOX_ANSWER_TIERS: 'read' });
    const held = one((await inbox(strict.app)).items, 'approval')[0];
    expect(held).toMatchObject({ action: expect.objectContaining({ label: 'Allow', confirm: true, body: { decision: 'allow' } }), dismiss: expect.objectContaining({ label: 'Deny' }), detail: 'Allowing it takes a second click. The agent wants to change files: a.txt' });
    await strict.app.request(`/api/sessions/${strict.asking}/cancel`, { method: 'POST' });
    await settled(strict.app, strict.asking);
  });

  it('keeps answering when one source fails, and names the one that did', async () => {
    const { app, asking } = await populated();
    app.services.proposals.list = () => { throw new Error('memory folder unreadable'); };
    const res = await app.request('/api/inbox');
    expect(res.status).toBe(200);
    const box = (await res.json()) as InboxResponse;
    expect(box.unavailable).toEqual([{ kind: 'memory', error: 'memory folder unreadable' }]);
    expect(one(box.items, 'memory')).toEqual([]);
    expect(one(box.items, 'approval')).toHaveLength(1);
    expect(one(box.items, 'schedule')).toHaveLength(2);
    await app.request(`/api/sessions/${asking}/cancel`, { method: 'POST' });
    await settled(app, asking);
  });

  it('cuts the list at the limit per kind and overall, while the counts still tell the whole story', async () => {
    const app = makeApp({ ACC_INBOX_KIND_LIMIT: '2', ACC_INBOX_LIMIT: '3', ACC_INBOX_MEMORY_FOLD_AT: '10' }, providers);
    const at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
    app.services.proposals.add(Array.from({ length: 5 }, (_, i) => ({ id: `m${i}`, kind: 'fact' as const, text: `fact ${i}`, projectId: null, sessionId: 's', sessionTitle: 't', source: 'rule' as const, confidence: 1, createdAt: at(i) })));
    for (let i = 0; i < 3; i++) app.services.merges.put({ id: `00000000-0000-4000-8000-00000000000${i}`, name: `skill-${i}`, description: '', body: '', rationale: '', kept: [], dropped: [], sources: [], model: 'm', createdAt: at(10 + i) });
    const box = await inbox(app);
    expect(box.counts).toMatchObject({ memory: 5, skill: 3 });
    expect(box.total).toBe(8);
    expect(box.items.map((i) => i.title)).toEqual(['skill-2', 'skill-1', 'fact 4']);
  });

  it('folds waiting memories into one line that opens Memory once there are more than the fold limit', async () => {
    const app = makeApp({ ACC_INBOX_MEMORY_FOLD_AT: '3' }, providers);
    const add = (n: number) => app.services.proposals.add(Array.from({ length: n }, (_, i) => ({ id: `f${n}-${i}`, kind: 'fact' as const, text: `fact ${n} ${i}`, projectId: null, sessionId: 's', sessionTitle: 't', source: 'rule' as const, confidence: 1, createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString() })));
    add(3);
    expect((await inbox(app)).items.filter((i) => i.kind === 'memory')).toHaveLength(3);
    add(2);
    const folded = (await inbox(app)).items.filter((i) => i.kind === 'memory');
    expect(folded).toEqual([expect.objectContaining({ title: '5 memories to review', action: null, open: expect.objectContaining({ view: 'memory' }) })]);
  });

  it('forgets a dismissed item until it changes, and refuses to dismiss what must be settled where it lives', async () => {
    const { app, project, asking } = await populated();
    const box = await inbox(app);
    const session = one(box.items, 'session')[0];
    const after = (await app.json<InboxResponse>('/api/inbox/dismiss', { method: 'POST', body: { id: session.id } })).body;
    expect(after.items.map((i) => i.id)).not.toContain(session.id);
    expect(after.counts.session).toBe(0);
    expect((await app.json('/api/inbox/dismiss', { method: 'POST', body: { id: one(box.items, 'approval')[0].id } })).status).toBe(409);
    expect((await app.json('/api/inbox/dismiss', { method: 'POST', body: { id: 'memory:p1' } })).status).toBe(409);
    expect((await app.json('/api/inbox/dismiss', { method: 'POST', body: { id: 'nothing:here' } })).status).toBe(404);
    expect((await app.json('/api/inbox/dismiss', { method: 'POST', body: {} })).status).toBe(400);

    const again = await start(app, project.id, 'failing', 'Try once more');
    await settled(app, again);
    expect(one((await inbox(app)).items, 'session').map((i) => i.open.sessionId)).toEqual([again]);
    await app.request(`/api/sessions/${asking}/cancel`, { method: 'POST' });
    await settled(app, asking);
  });

  it('can be read from a signed-in phone, while each action keeps its own remote rule', async () => {
    const app = makeApp({ ACC_REMOTE_HOSTS: HOST, ACC_REMOTE_USERS: 'alice@example.com' }, providers);
    const phone = (route: string, method = 'GET') => app.request(route, { method, headers: { host: HOST, [TAILSCALE_LOGIN_HEADER]: 'alice@example.com' } });
    const res = await phone('/api/inbox');
    expect(res.status).toBe(200);
    expect(((await res.json()) as InboxResponse).items).toEqual([]);
    expect((await app.request('/api/inbox', { headers: { host: HOST } })).status).toBe(403);
    expect((await phone('/api/isolation/sessions/x1/merge', 'POST')).status).toBe(403);
  });
});

describe('an approval in the inbox', () => {
  const session = { id: 's1', projectId: 'p1', projectName: 'Alpha', title: 'Tidy up', pendingApprovals: 1, updatedAt: '2026-11-11T00:00:00.000Z' } as SessionSummary;
  const ctx = { name: () => 'Alpha', recent: () => true };
  const ask = (extra: Record<string, unknown> = {}) => [{ kind: 'approval', approvalId: 'a1', tool: 'Write', summary: 'notes.md', state: 'pending', tier: 'write', seq: 1, at: session.updatedAt, turn: 1, ...extra }] as SessionEvent[];

  it('is never answerable here when ERZA flagged the command dangerous, whatever the tier', () => {
    const [item] = approvals([session], () => ask({ danger: 'deletes the repository' }), ['write'], ctx);
    expect(item).toMatchObject({ action: null, dismiss: null, detail: 'Flagged dangerous: deletes the repository. Open the chat to decide. The agent wants to change files: notes.md' });
  });

  it('offers only the session grant for a soft danger kind, still never a plain Allow', () => {
    const [item] = approvals([session], () => ask({ danger: 'runs a script it wrote in the same command', scope: 'session', reason: 'this kind of command' }), ['write'], ctx);
    expect(item).toMatchObject({ action: null, dismiss: null });
    expect(item.also).toEqual([{ label: 'Allow this kind for the rest of this chat', done: 'Allowed for this chat', method: 'POST', path: '/api/sessions/s1/approvals/a1', body: { decision: 'allow-session' } }]);
  });

  it('asks for a second click on a tier it does not answer in one, such as an agent that names its calls itself', () => {
    const [item] = approvals([session], () => ask({ tier: 'external', tool: 'acp execute', summary: 'npm test' }), ['write'], ctx);
    expect(item).toMatchObject({ action: { label: 'Allow', confirm: true, path: '/api/sessions/s1/approvals/a1', body: { decision: 'allow' } }, dismiss: { label: 'Deny', body: { decision: 'deny' } }, detail: 'Allowing it takes a second click. The agent wants to use an outside tool: npm test' });
    expect(approvals([session], () => ask({ tier: 'external' }), ['write', 'external'], ctx)[0].action).not.toHaveProperty('confirm');
  });

  it('lists only requests still open, and leaves a tier without a known risk to the session', () => {
    expect(approvals([session], () => [...ask(), ...ask({ state: 'denied', seq: 2 })], ['write'], ctx)).toEqual([]);
    expect(approvals([session], () => ask({ tier: undefined }), ['write'], ctx)[0].action).toBeNull();
  });
});

describe('a skill that keeps going wrong in the inbox', () => {
  const at = '2026-11-11T00:00:00.000Z';
  const skill = { id: 'sk1', name: 'pdf-forms', path: '/s/pdf-forms/SKILL.md' };
  const s = (id: string, status: SessionSummary['status'], opened = ['sk1'], updatedAt = at) =>
    ({ id, projectId: 'p1', projectName: 'Alpha', title: id, status, updatedAt, skillsOpened: opened, capabilities: { context: false, skills: [skill], mcp: [], mcpSkipped: null } }) as unknown as SessionSummary;
  const failedLast = [
    { kind: 'tool', phase: 'call', toolId: 'c', name: 'Bash', summary: 'npm test', seq: 1, at, turn: 1 },
    { kind: 'tool', phase: 'result', toolId: 'c', name: 'Bash', summary: '', isError: true, seq: 2, at, turn: 1 },
  ] as SessionEvent[];
  const events = (id: string) => (id === 'b1' ? failedLast : []);
  const ctx = { name: () => 'Alpha', recent: (iso: string) => iso >= at };

  it('offers a draft once enough recent sessions with it went wrong, keyed by the count', () => {
    const sessions = [s('f1', 'failed'), s('b1', 'completed'), s('k1', 'cancelled'), s('ok', 'completed'), s('old', 'failed', ['sk1'], '2026-01-01T00:00:00.000Z'), s('other', 'failed', [])];
    const [item, ...rest] = skillTrouble(sessions, events, [], 2, ctx);
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ id: 'skill-trouble:sk1:2', kind: 'skill', tone: 'warn', title: '“pdf-forms” keeps going wrong', action: { method: 'POST', path: '/api/skills/sk1/repair-draft' }, open: { view: 'skills', focus: 'sk1' } });
    expect(skillTrouble(sessions, events, [], 3, ctx)).toEqual([]);
  });

  it('stays quiet while an improvement of that skill already waits', () => {
    const draft = { id: 'd1', updates: { id: 'sk1', name: 'pdf-forms', path: skill.path, owned: true, before: '' } } as SkillMergeDraft;
    expect(skillTrouble([s('f1', 'failed'), s('f2', 'limited')], events, [draft], 2, ctx)).toEqual([]);
  });
});

describe('a project waiting for its folder to be allowed', () => {
  const entry = (kind: string, detail: string) => ({ kind, runtime: 'claude', where: '.claude/settings.json', detail, runs: 'x', known: false }) as RunEntry;

  it('says in plain words what the folder starts, counted by kind, with an allow action and a way to read the list', () => {
    const [item, ...rest] = unreviewedProjects([
      { id: 'b1', name: 'Backend', addedAt: '2026-11-15T00:00:00.000Z', pending: [entry('hook', 'PreToolUse'), entry('hook', 'PostToolUse'), entry('mcp', 'github')] },
      { id: 'f1', name: 'Frontend', addedAt: '2026-11-15T00:00:00.000Z', pending: [] },
    ]);
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ id: 'runs:b1', kind: 'approval', tone: 'warn', title: 'Choose how agents work in Backend', open: { view: 'overview', projectId: 'b1' }, action: { method: 'POST', path: '/api/projects/b1/runs/accept' } });
    expect(item.detail).toContain('2 hooks, 1 MCP server');
  });

  it('is listed in the inbox for a registered project that starts things of its own, and gone once allowed', async () => {
    const app = makeApp();
    const root = tempDir('runs-inbox');
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'pwsh -File guard.ps1' }] }] } }));
    const { project } = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { path: root, name: 'Guarded' } })).body;
    expect((await inbox(app)).items.some((i) => i.id === `runs:${project.id}`)).toBe(true);
    await app.json(`/api/projects/${project.id}/runs/accept`, { method: 'POST' });
    expect((await inbox(app)).items.some((i) => i.id === `runs:${project.id}`)).toBe(false);
  });

  it('shows a changed startup file at once however long the scan is kept, and starting a session still reads the folder fresh', async () => {
    const hook = JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'pwsh -File guard.ps1' }] }] } });
    const listed = async (app: TestApp, id: string) => (await inbox(app)).items.some((i) => i.id === `runs:${id}`);
    for (const ms of ['600000', '0']) {
      const app = makeApp({ ACC_INBOX_RUNS_CACHE_MS: ms }, providers);
      const root = plainRepo('runs-cache');
      const project = await register(app, root);
      expect(await listed(app, project.id)).toBe(false);
      fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
      fs.writeFileSync(path.join(root, '.claude', 'settings.json'), hook);
      expect(await listed(app, project.id)).toBe(true);
      expect((await app.json('/api/sessions', { method: 'POST', body: { projectId: project.id, provider: 'writing', prompt: 'go' } })).status).toBe(409);
    }
  });
});

describe('inbox order', () => {
  it('puts what only the person can decide first, then the rest newest first', async () => {
    const at = (m: number) => new Date(Date.UTC(2026, 0, 1, 0, m)).toISOString();
    const item = (id: string, kind: InboxItem['kind'], since: string) => ({ id, kind, since, projectId: null, projectName: null, title: id, detail: '', tone: 'neutral', open: { label: '', view: 'inbox', projectId: null }, action: null, dismiss: null }) as InboxItem;
    const box = await collectInbox([{ kind: 'memory', read: () => [item('newest-memory', 'memory', at(9))] }, { kind: 'approval', read: () => [item('old-decision', 'approval', at(1))] }, { kind: 'skill', read: () => [item('skill', 'skill', at(5))] }], new Set(), { perKind: 10, total: 10 });
    expect(box.items.map((i) => i.id)).toEqual(['old-decision', 'newest-memory', 'skill']);
  });

  it('says more approvals may wait only when the first page of them was full', async () => {
    const mk = (n: number) => ({ id: `workflow-approval:${n}`, kind: 'approval', since: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString(), projectId: null, projectName: null, title: 't', detail: '', tone: 'neutral', open: { label: '', view: 'inbox', projectId: null }, action: null, dismiss: null }) as InboxItem;
    const sources = [{ kind: 'approval' as const, read: () => [mk(1), mk(2)] }];
    expect((await collectInbox(sources, new Set(), { perKind: 10, total: 10, approvalPage: 2 })).moreApprovals).toBe(true);
    expect((await collectInbox(sources, new Set(), { perKind: 10, total: 10, approvalPage: 3 })).moreApprovals).toBeUndefined();
    expect((await collectInbox(sources, new Set(), { perKind: 10, total: 10 })).moreApprovals).toBeUndefined();
  });
});

describe('inbox notes', () => {
  it('keeps a project note across listings, names its project, and survives other notes being added', async () => {
    const app = makeApp();
    const project = await register(app, plainRepo('inbox-notes'));
    const mine = app.services.inboxNotes.add({ title: 'Report ready', message: 'Q3', projectId: project.id });
    const older = app.services.inboxNotes.add({ title: 'Old one', message: 'no project' });
    for (let i = 0; i < 3; i++) app.services.inboxNotes.add({ title: `Later ${i}`, message: 'x', projectId: project.id });
    for (let i = 0; i < 2; i++) {
      const notes = (await inbox(app)).items.filter((n) => n.kind === 'note');
      expect(notes.find((n) => n.id === `note:${mine}`)).toMatchObject({ projectId: project.id, projectName: project.name });
      expect(notes.find((n) => n.id === `note:${older}`)).toMatchObject({ projectId: null, projectName: null });
    }
  });

  it('does not overwrite a notes file it cannot read', async () => {
    const app = makeApp();
    app.services.inboxNotes.add({ title: 'Keep me', message: 'x' });
    const file = path.join(app.store.dir, 'inbox-notes.json');
    fs.writeFileSync(file, '{ broken');
    app.services.inboxNotes.add({ title: 'New', message: 'y' });
    expect(fs.readdirSync(app.store.dir).some((f) => f.startsWith('inbox-notes.json.unreadable-'))).toBe(true);
  });
});
