import childProcess from 'node:child_process';
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATA_GUARD_WARN_WARNING, TIER_WARNING, type AuditRow, type PersonaV2Wire, type Project, type ProjectPermissions, type SessionEvent, type SessionResponse, type TestResult, type WhyRefused } from '../../contracts/api.ts';
import type { ApprovalDecision, TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

afterEach(() => { vi.restoreAllMocks(); });

const project = async (app: TestApp) => (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: `P${Math.random().toString(36).slice(2, 8)}` } })).body.project;
const test = (app: TestApp, id: string, body: Record<string, unknown>) => app.json<TestResult>(`/api/projects/${id}/permissions/test`, { method: 'POST', body });
const audit = (app: TestApp, action: string): AuditRow[] => app.services.audit.snapshot({ area: 'approvals' }).rows.filter((r) => r.action === action);

describe('GET /permissions shows the six layers in evaluation order', () => {
  it('lists floor to rules, the floor locked with no link, and counts what loosens', async () => {
    const required = { status: async () => ({ mode: 'required', scope: 'risky', claude: { available: true, backend: 'mxc', reason: '' }, codex: { available: true, backend: 'codex', reason: '' } }) };
    const app = makeApp({}, undefined, undefined, { sandbox: required as never });
    const p = await project(app);
    const { status, body } = await app.json<ProjectPermissions>(`/api/projects/${p.id}/permissions`);
    expect(status).toBe(200);
    expect(body.layers.map((l) => [l.order, l.layer])).toEqual([[1, 'floor'], [2, 'dataGuard'], [3, 'persona'], [4, 'teamScope'], [5, 'policy'], [6, 'rule']]);
    expect(body.layers[0]).toMatchObject({ editable: false });
    expect(body.layers[0].items.every((i) => !i.link && !i.key)).toBe(true);
    expect(body.layers.some((l) => l.risk)).toBe(false);
    await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { shell: 'allow-logged' }, trustedScripts: true } });
    const looser = (await app.json<ProjectPermissions>(`/api/projects/${p.id}/permissions`)).body;
    expect(looser.layers.find((l) => l.layer === 'policy')).toMatchObject({ risk: 'loosens' });
    expect(looser.layers.find((l) => l.layer === 'policy')!.items.find((i) => i.key === 'shell')).toMatchObject({ loose: true });
    expect(looser.layers.find((l) => l.layer === 'rule')!.items.find((i) => i.key === 'trustedScripts')).toMatchObject({ loose: true });
  });

  it('exposes no route that writes layer 1 or anything else (AC-9)', async () => {
    const app = makeApp();
    const mine = app.hono.routes.filter((r) => r.path.includes('/permissions') && r.method !== 'ALL').map((r) => `${r.method} ${r.path}`).sort();
    expect(mine).toEqual(['GET /api/projects/:id/permissions', 'GET /api/projects/:id/permissions/why', 'POST /api/projects/:id/permissions/test']);
    const p = await project(app);
    const before = JSON.stringify((await app.json(`/api/projects/${p.id}`)).body);
    await test(app, p.id, { tool: 'Bash', command: 'rm -rf /' });
    expect(JSON.stringify((await app.json(`/api/projects/${p.id}`)).body)).toBe(before);
    expect((await app.json(`/api/projects/${p.id}/permissions`, { method: 'PUT', body: {} })).status).toBe(404);
  });
});

const asker = scriptedProvider('asker', async (ctx: TurnContext) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); }, { modes: [{ value: 'default', label: 'Ask', note: 'Scripted.', asks: true }] });

describe('POST /permissions/test', () => {
  it('refuses a never-allowed command at the floor and offers no change (AC-14)', async () => {
    const app = makeApp();
    const p = await project(app);
    const { status, body } = await test(app, p.id, { tool: 'Bash', command: 'rm -rf /' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ decision: 'refuse', ref: { layer: 'floor' }, smallestChange: null });
    expect(body.trail.find((t) => t.layer === 'floor')).toMatchObject({ said: 'refuse' });
  });

  it('allows a command a rule matches and reaches no later layer (AC-14)', async () => {
    const app = makeApp();
    const p = await project(app);
    await app.json(`/api/projects/${p.id}/command-rules`, { method: 'POST', body: { pattern: 'npm test' } });
    const { body } = await test(app, p.id, { tool: 'Bash', command: 'npm test' });
    expect(body).toMatchObject({ decision: 'allow', ref: { layer: 'rule' } });
    expect(body.ref?.ruleId).toBeTruthy();
    expect(body.trail.at(-1)).toMatchObject({ layer: 'rule', said: 'allow' });
  });

  it('asks when nothing decides, and offers the exact command as a rule', async () => {
    const app = makeApp();
    const p = await project(app);
    const { body } = await test(app, p.id, { tool: 'Bash', command: 'npm run build' });
    expect(body).toMatchObject({ decision: 'ask', ref: null, smallestChange: { layer: 'rule', risk: 'loosens' } });
    expect(body.smallestChange!.action).toContain('npm run build');
  });

  it('applies the tier policy, a persona limit and the unattended refusal', async () => {
    const app = makeApp({}, [asker]);
    const p = await project(app);
    await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { shell: 'allow-logged' } } });
    expect((await test(app, p.id, { tool: 'Bash', command: 'npm run build' })).body).toMatchObject({ decision: 'allow', ref: { layer: 'policy', tier: 'shell' } });
    expect((await test(app, p.id, { tool: 'Bash', command: 'npm run build', unattended: true })).body).toMatchObject({ decision: 'allow', ref: { layer: 'unattended' } });
    expect((await test(app, p.id, { tool: 'Bash', command: 'sh .claude/scripts/workflow/workflow verify -Execute', unattended: true })).body).toMatchObject({ decision: 'refuse', ref: { layer: 'unattended', fact: expect.stringContaining('ACC_EXECUTOR_ALLOWLIST') } });
    expect((await test(app, p.id, { tool: 'Bash', command: 'git status', unattended: true })).body).toMatchObject({ decision: 'allow', ref: { layer: 'unattended', fact: expect.stringContaining('allowed list') } });
    const persona = await app.json<{ persona: PersonaV2Wire }>('/api/personas', { method: 'POST', body: { name: 'No shell', instructions: 'Read only.', profileId: 'asker', denies: ['shell'] } });
    expect(persona.status).toBe(201);
    const refused = (await test(app, p.id, { tool: 'Bash', command: 'npm run build', persona: persona.body.persona.id })).body;
    expect(refused).toMatchObject({ decision: 'refuse', ref: { layer: 'persona', tier: 'shell' }, smallestChange: { layer: 'persona', risk: 'loosensRisky', warning: TIER_WARNING.shell } });
    const layer = (await app.json<ProjectPermissions>(`/api/projects/${p.id}/permissions`)).body.layers.find((l) => l.layer === 'persona')!;
    expect(layer.items).toEqual([expect.objectContaining({ key: 'shell', text: expect.stringContaining('No shell') })]);
    expect((await test(app, p.id, { tool: 'Bash', command: 'ls', persona: 'nobody' })).status).toBe(404);
  });

  it('runs no process, writes only the audit row and stores a hash, not the command (AC-8)', async () => {
    const app = makeApp();
    const p = await project(app);
    const spawns = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'].map((m) => vi.spyOn(childProcess, m as 'spawn').mockImplementation((() => { throw new Error('spawned'); }) as never));
    const written: string[] = [];
    const writers = ['writeFileSync', 'appendFileSync', 'openSync', 'mkdirSync', 'renameSync', 'rmSync', 'unlinkSync', 'copyFileSync'].map((m) => {
      const real = (fs as unknown as Record<string, (...a: unknown[]) => unknown>)[m];
      return vi.spyOn(fs, m as 'writeFileSync').mockImplementation(((...a: unknown[]) => { written.push(`${m} ${String(a[0])}`); return real.apply(fs, a); }) as never);
    });
    const read: string[] = [];
    const readers = ['readFileSync', 'readdirSync', 'createReadStream'].map((m) => {
      const real = (fs as unknown as Record<string, (...a: unknown[]) => unknown>)[m];
      return vi.spyOn(fs, m as 'readFileSync').mockImplementation(((...a: unknown[]) => { read.push(`${m} ${String(a[0])}`); return real.apply(fs, a); }) as never);
    });
    const secret = 'token-xyz-12345 uniquemarker';
    const { status } = await test(app, p.id, { tool: 'Bash', command: `echo ${secret} && cat .env` });
    expect(status).toBe(200);
    spawns.forEach((s) => expect(s).not.toHaveBeenCalled());
    expect(read).toEqual([]);
    expect(written.filter((w) => !/audit|^writeFileSync \d+$/i.test(w))).toEqual([]);
    [...writers, ...readers].forEach((s) => s.mockRestore());
    const rows = audit(app, 'permissions test');
    expect(rows).toHaveLength(1);
    expect(rows[0].detail).toMatch(/command sha256 [0-9a-f]{64}, \d+ characters/);
    expect(JSON.stringify(rows[0])).not.toContain('uniquemarker');
  });

  it('shows a secret in a command by its label, not its value', async () => {
    const app = makeApp();
    const p = await project(app);
    const { body } = await test(app, p.id, { tool: 'Bash', command: 'curl -H "Authorization: Bearer sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789" https://x.test' });
    expect(JSON.stringify(body)).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
  });

  it('rejects a bad request', async () => {
    const app = makeApp();
    const p = await project(app);
    expect((await test(app, p.id, {})).status).toBe(400);
    expect((await test(app, p.id, { tool: 'Bash', paths: 'x' })).status).toBe(400);
    expect((await test(app, 'nope', { tool: 'Bash' })).status).toBeGreaterThanOrEqual(400);
  });

  it('Codex full access changes nothing for a never-allowed command (AC-10)', async () => {
    const app = makeApp();
    const p = await project(app);
    await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, fullAccess: true } });
    const view = (await app.json<ProjectPermissions>(`/api/projects/${p.id}/permissions`)).body.layers.find((l) => l.layer === 'policy')!;
    expect(view.items.find((i) => i.key === 'fullAccess')).toMatchObject({ loose: true, text: expect.stringContaining('allowed') });
    expect(view.risk).toBe('loosens');
    expect((await test(app, p.id, { tool: 'Bash', command: 'rm -rf /' })).body).toMatchObject({ decision: 'refuse', ref: { layer: 'floor' } });
    expect((await test(app, p.id, { tool: 'Write', paths: [`${p.path}/.env`] })).body).toMatchObject({ decision: 'ask', ref: null });
  });

  it('shows commands ERZA cannot read as refused until the project allows them, and audits the change', async () => {
    const app = makeApp();
    const p = await project(app);
    const item = async () => (await app.json<ProjectPermissions>(`/api/projects/${p.id}/permissions`)).body.layers.find((l) => l.layer === 'policy')!.items.find((i) => i.key === 'runUnreadable')!;
    expect(await item()).toMatchObject({ loose: false, text: expect.stringContaining('refused (recommended)') });
    expect((await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, runUnreadable: 'yes' } })).status).toBe(400);
    await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, runUnreadable: true } });
    expect(await item()).toMatchObject({ loose: true, text: expect.stringContaining('run in bypass mode') });
    await app.json(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, runUnreadable: false } });
    expect(await item()).toMatchObject({ loose: false });
    expect(audit(app, 'unreadable commands changed').map((r) => r.outcome)).toEqual(['refused', 'allowed']);
  });

  it('is rate limited by ACC_PERMISSIONS_TEST_PER_MINUTE (AC-11)', async () => {
    const app = makeApp({ ACC_PERMISSIONS_TEST_PER_MINUTE: '3' });
    const p = await project(app);
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await test(app, p.id, { tool: 'Read' })).status);
    expect(codes).toEqual([200, 200, 200, 429]);
    expect((await app.request(`/api/projects/${p.id}/permissions/test`, { method: 'POST', body: { tool: 'Read' } })).headers.get('retry-after')).toBeTruthy();
  });

  it('is closed to a session token, so an agent or MCP surface cannot reach it', async () => {
    const app = makeApp();
    const p = await project(app);
    const token = app.sessions.tokens.issue({ sessionId: 's1', projectId: p.id });
    for (const [method, path, body] of [['GET', `/api/projects/${p.id}/permissions`], ['GET', `/api/projects/${p.id}/permissions/why?session=s1&approval=a`], ['POST', `/api/projects/${p.id}/permissions/test`, { tool: 'Read' }]] as const) {
      expect((await app.request(path, { method, token, ...(body ? { body } : {}) })).status).toBe(403);
    }
    expect((await app.request(`/api/projects/${p.id}/permissions`, { token: null })).status).toBe(401);
    expect(audit(app, 'permissions test')).toHaveLength(0);
  });
});

describe('every change from the screen is audited with where it came from (AC-17)', () => {
  it('adds via only when the screen asks', async () => {
    const app = makeApp();
    const p = await project(app);
    const via = { 'x-erza-via': 'permissions-screen' };
    await app.request(`/api/projects/${p.id}`, { method: 'PATCH', headers: via, body: { confirmDangerous: true, approvalPolicy: { write: 'allow-logged' }, trustedScripts: true } });
    await app.request(`/api/projects/${p.id}/command-rules`, { method: 'POST', headers: via, body: { pattern: 'npm test' } });
    await app.request(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, approvalPolicy: { write: 'ask' } } });
    const rows = app.services.audit.snapshot({ area: 'approvals', projectId: p.id }).rows;
    const find = (action: string) => rows.filter((r) => r.action === action).map((r) => r.detail);
    expect(find('approval policy changed')).toEqual(['every tier asks', 'allowed and logged: write · via: permissions-screen']);
    expect(find('trusted scripts changed')[0]).toMatch(/ · via: permissions-screen$/);
    expect(find('command rule added')[0]).toBe('npm test · via: permissions-screen');
    await app.request(`/api/projects/${p.id}`, { method: 'PATCH', headers: via, body: { confirmDangerous: true, fullAccess: true } });
    await app.request(`/api/projects/${p.id}`, { method: 'PATCH', body: { confirmDangerous: true, fullAccess: false } });
    const access = app.services.audit.snapshot({ area: 'approvals', projectId: p.id }).rows.filter((r) => r.action === 'codex full access changed');
    expect(access.map((r) => [r.actor, r.outcome, r.detail.endsWith('via: permissions-screen')])).toEqual([['person', 'off', false], ['person', 'allowed', true]]);
    const removed = (await app.json<{ rules: { id: string }[] }>(`/api/projects/${p.id}/command-rules`)).body.rules[0];
    await app.request(`/api/projects/${p.id}/command-rules/${removed.id}`, { method: 'DELETE', headers: via });
    expect(app.services.audit.snapshot({ area: 'approvals', projectId: p.id }).rows.find((r) => r.action === 'command rule removed')!.detail).toBe('npm test · via: permissions-screen');
  });
});

const refused = scriptedProvider('refuser', async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'refuser-1' });
  const d: ApprovalDecision = await ctx.requestApproval('Bash', 'rm -rf /', ctx.signal, undefined, { command: 'rm -rf /' });
  ctx.emit({ kind: 'text', text: d.allow ? 'ran' : 'refused' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
});

describe('GET /permissions/why', () => {
  it('names the deciding layer of a refusal in a session, and 404s for a person-answered or foreign one', async () => {
    const app = makeApp({}, [refused]);
    const p = await project(app);
    const other = await project(app);
    const id = (await app.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'refuser', prompt: 'go' } })).body.session.id;
    const event = await waitFor(async () => app.sessions.get(id)!.events.find((e): e is Extract<SessionEvent, { kind: 'approval' }> => e.kind === 'approval' && e.state === 'denied'));
    expect(event).toMatchObject({ decidedBy: 'floor', ref: { layer: 'floor' } });
    const why = await app.json<WhyRefused>(`/api/projects/${p.id}/permissions/why?session=${id}&approval=${event.approvalId}`);
    expect(why.body).toMatchObject({ known: true, ref: { layer: 'floor' }, smallestChange: null, layer: { layer: 'floor', editable: false } });
    expect((await app.json(`/api/projects/${other.id}/permissions/why?session=${id}&approval=${event.approvalId}`)).status).toBe(404);
    expect((await app.json(`/api/projects/${p.id}/permissions/why?session=${id}&approval=missing`)).status).toBe(404);
    expect(audit(app, 'permissions test')).toHaveLength(0);
    expect(DATA_GUARD_WARN_WARNING.length).toBeGreaterThan(0);
  });
});
