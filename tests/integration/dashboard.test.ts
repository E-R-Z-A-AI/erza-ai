import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DashboardActivity, DashboardDrillResponse, DashboardLayer, DashboardLayerId, DashboardResponse, McpConnection, McpConnectionsResponse, Project, SchedulesResponse, SkillsResponse } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { writeClaudeConfig, writeSkill } from '../support/library.ts';
import { scriptedProvider } from '../support/providers.ts';

const MODES = [{ value: 'plan', label: 'Plan', note: '' }, { value: 'default', label: 'Default', note: '' }];
const provider = scriptedProvider('claude', async (ctx) => {
  ctx.emit({ kind: 'init', providerSessionId: `p-${Math.random()}` });
  if (ctx.prompt.includes('BREAK')) {
    ctx.emit({ kind: 'tool', phase: 'call', toolId: 'c', name: 'Bash', summary: 'npm test' });
    ctx.emit({ kind: 'tool', phase: 'result', toolId: 'c', name: 'Bash', summary: '', isError: true });
  }
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', text: 'done', costUsd: 0.25, usage: { input_tokens: 10, output_tokens: 5 } });
}, { modes: MODES, defaultMode: 'plan' });

const get = async (app: TestApp) => (await app.json<DashboardResponse>('/api/dashboard')).body;
const layer = (d: DashboardResponse, id: DashboardLayerId) => d.layers.find((l) => l.id === id) as DashboardLayer;
const send = <T = Record<string, unknown>>(app: TestApp, url: string, body: unknown = {}, method = 'POST') => app.json<T>(url, { method, body });
const project = async (app: TestApp, body: Record<string, unknown>) => (await send<{ project: Project }>(app, '/api/projects', body)).body.project;

describe('GET /api/dashboard', () => {
  it('reports every layer as not set up on a fresh install, in order, with a place to fix each', async () => {
    const app = makeApp({}, [provider]);
    const d = await get(app);
    expect(d.layers.map((l) => l.id)).toEqual(['identity', 'context', 'skills', 'memory', 'connections', 'verification', 'automations']);
    for (const l of d.layers) expect(l, l.id).toMatchObject({ state: 'empty', fix: { view: expect.any(String) } });
    expect(d.layers.every((l) => l.missing && l.summary)).toBe(true);
    expect(d.chain.ok).toBe(true);
    const a = (await app.json<DashboardActivity>('/api/dashboard/activity')).body;
    expect(a).toMatchObject({ range: '7d', unit: 'day', projectId: null, now: { running: 0, waiting: 0 }, usage: { from: null, series: [] }, knowledge: [], schedules: [] });
    expect(a.buckets).toHaveLength(7);
  });

  it('turns each layer from empty to ready, or to a named problem, as the data changes', async () => {
    const dir = tempDir('dash');
    const skillRoot = path.join(dir, 'skills');
    const claudeConfig = path.join(dir, 'claude.json');
    const toolsFile = path.join(dir, 'tools.json');
    const server = path.join(dir, 'server.mjs');
    fs.writeFileSync(toolsFile, JSON.stringify([{ name: 'a', description: 'a tool', inputSchema: { type: 'object', properties: {} } }]));
    fs.writeFileSync(server, `import fs from 'node:fs'; import readline from 'node:readline';
const tools = JSON.parse(fs.readFileSync(process.env.TOOLS_FILE, 'utf8'));
const answer = (m) => m.method === 'initialize' ? { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'pinned', version: '1' } } : m.method === 'tools/list' ? { tools } : m.method === 'ping' ? {} : undefined;
readline.createInterface({ input: process.stdin }).on('line', (line) => { if (!line.trim()) return; const m = JSON.parse(line); if (m.id === undefined) return; const r = answer(m); process.stdout.write(JSON.stringify(r === undefined ? { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } } : { jsonrpc: '2.0', id: m.id, result: r }) + '\\n'); });
`);
    writeClaudeConfig(claudeConfig, {
      'good.srv': { type: 'stdio', command: process.execPath, args: [server], env: { TOOLS_FILE: toolsFile } },
      'dead.srv': { type: 'stdio', command: path.join(dir, 'no-such-program'), args: [] },
    });
    const goodSkill = writeSkill(skillRoot, 'tidy-notes', { name: 'tidy-notes', description: 'Tidies notes' });
    writeSkill(skillRoot, 'odd-folder', { name: 'other-name', description: 'Name differs from its folder' });

    const app = makeApp({ ACC_CLAUDE_CONFIG: claudeConfig, ACC_SKILL_ROOTS: skillRoot, ACC_MCP_TEST_TIMEOUT_MS: '15000' }, [provider], tempDir('dashdata'));
    const alpha = await project(app, { name: 'Alpha', description: 'The first project' });
    const beta = await project(app, { name: 'Beta' });

    // identity
    await send(app, '/api/memory/identity', { identity: 'I write in Arabic and English.' }, 'PUT');
    expect(layer(await get(app), 'identity')).toMatchObject({ state: 'ready', missing: null, facts: [{ label: 'Profile', value: expect.stringContaining('of 6000') }, { label: 'Memory', value: 'active' }] });
    await send(app, '/api/memory/paused', { paused: true }, 'PUT');
    expect(layer(await get(app), 'identity')).toMatchObject({ state: 'attention', missing: expect.stringMatching(/paused/), fix: { view: 'memory' } });
    await send(app, '/api/memory/paused', { paused: false }, 'PUT');
    const { identityPath } = (await app.json<{ identityPath: string }>('/api/memory')).body;
    const old = new Date(Date.now() - 100 * 86_400_000);
    fs.utimesSync(identityPath, old, old);
    expect(layer(await get(app), 'identity')).toMatchObject({ state: 'attention', summary: 'Profile unchanged for 100 days', fix: { label: 'Review your profile', view: 'memory' } });
    await send(app, '/api/memory/identity', { identity: 'I write in Arabic and English.' }, 'PUT');
    expect(layer(await get(app), 'identity')).toMatchObject({ state: 'ready' });

    // context
    expect(layer(await get(app), 'context')).toMatchObject({ state: 'attention', summary: '1 of 2 projects described', missing: expect.stringContaining('Beta'), fix: { view: 'overview', projectId: beta.id } });
    await send(app, `/api/projects/${beta.id}`, { goals: 'Ship the notes app' }, 'PATCH');
    expect(layer(await get(app), 'context')).toMatchObject({ state: 'ready', missing: null });

    // skills: a spec warning, then a change after enabling
    const skills = (await app.json<SkillsResponse>('/api/skills?rescan=1')).body.skills;
    const tidy = skills.find((s) => s.name === 'tidy-notes')!;
    const odd = skills.find((s) => s.name === 'other-name')!;
    await send(app, `/api/projects/${alpha.id}/skills/${tidy.id}`, { enabled: true }, 'PUT');
    expect(layer(await get(app), 'skills')).toMatchObject({ state: 'ready', summary: '1 skill enabled' });
    await send(app, `/api/projects/${alpha.id}/skills/${odd.id}`, { enabled: true }, 'PUT');
    expect(layer(await get(app), 'skills')).toMatchObject({ state: 'attention', missing: expect.stringContaining('departs from the skill spec: other-name') });
    await send(app, `/api/projects/${alpha.id}/skills/${odd.id}`, { enabled: false }, 'PUT');
    fs.appendFileSync(goodSkill, '\nNow also does something else.\n');
    expect(layer(await get(app), 'skills')).toMatchObject({ state: 'attention', missing: expect.stringContaining('changed since enabled: tidy-notes'), facts: expect.arrayContaining([{ label: 'Changed since enabled', value: '1' }]) });

    // memory: an entry, then one left behind by a removed project
    const gone = await project(app, { name: 'Gone' });
    await send(app, '/api/memory/entries', { text: 'Gone used tabs', kind: 'fact', projectId: gone.id });
    expect(layer(await get(app), 'memory')).toMatchObject({ state: 'ready', summary: '1 entry remembered' });
    await app.request(`/api/projects/${gone.id}`, { method: 'DELETE' });
    expect(layer(await get(app), 'memory')).toMatchObject({ state: 'attention', missing: expect.stringContaining('removed project'), facts: expect.arrayContaining([{ label: 'From removed projects', value: '1' }]) });

    // connections: one failing, one changed since approved; the built-in is left out
    const conns = async () => (await app.json<McpConnectionsResponse>('/api/mcp/connections')).body.connections;
    const named = async (name: string) => (await conns()).find((c: McpConnection) => c.name === name)!;
    const good = await named('good.srv');
    const dead = await named('dead.srv');
    await send(app, `/api/mcp/connections/${good.id}/test`);
    await send(app, `/api/mcp/connections/${dead.id}/test`);
    await send(app, `/api/projects/${alpha.id}/mcp/${good.id}`, { enabled: true }, 'PUT');
    const failing = layer(await get(app), 'connections');
    expect(failing).toMatchObject({ state: 'attention', missing: expect.stringContaining('failing: dead.srv') });
    expect(failing.facts[0].value).toBe('1 healthy, 1 failing, 0 not tested');
    expect(failing.missing).not.toMatch(/ERZA/i);
    fs.writeFileSync(toolsFile, JSON.stringify([{ name: 'a', description: 'now different', inputSchema: { type: 'object', properties: {} } }]));
    await send(app, `/api/mcp/connections/${good.id}/test`);
    expect(layer(await get(app), 'connections')).toMatchObject({ missing: expect.stringContaining('tools changed since you approved them: good.srv'), facts: expect.arrayContaining([{ label: 'Changed since approved', value: '1' }]) });
    await send(app, `/api/projects/${alpha.id}/mcp/${good.id}`, { enabled: false }, 'PUT');
    writeClaudeConfig(claudeConfig, { 'good.srv': { type: 'stdio', command: process.execPath, args: [server], env: { TOOLS_FILE: toolsFile } } });
    await app.json('/api/mcp/connections?rescan=1');
    expect(layer(await get(app), 'connections')).toMatchObject({ state: 'ready', summary: expect.stringContaining('none failing') });

    // verification: a session whose last command failed
    expect(layer(await get(app), 'verification').state).toBe('empty');
    const started = await send<{ session: { id: string } }>(app, '/api/sessions', { projectId: alpha.id, provider: 'claude', prompt: 'BREAK the build', mode: 'plan' });
    await waitFor(async () => app.sessions.get(started.body.session.id)?.status === 'completed');
    expect(layer(await get(app), 'verification')).toMatchObject({ state: 'attention', summary: '1 session blocked', missing: expect.stringContaining('failing command'), fix: { view: 'sessions', projectId: alpha.id } });

    // automations: needs a manual run, then auto-disabled
    expect(layer(await get(app), 'automations').state).toBe('empty');
    const made = await send<SchedulesResponse>(app, '/api/schedules', { projectId: alpha.id, title: 'Morning brief', prompt: 'brief me', providerId: 'claude', cadence: { kind: 'daily', at: '09:00' } });
    const schedule = made.body.schedules[0];
    expect(layer(await get(app), 'automations')).toMatchObject({ state: 'attention', summary: '0 of 1 schedule on', missing: expect.stringContaining('needs a manual run before it can be turned on: Morning brief') });
    await send(app, `/api/schedules/${schedule.id}/run`);
    const active = app.services.schedules.store.require(schedule.id).active!.sessionId!;
    await waitFor(async () => !app.sessions.isActive(active));
    await app.services.schedules.tick(scheduleEnv(app.services));
    await send(app, `/api/schedules/${schedule.id}`, { enabled: true }, 'PATCH');
    const on = layer(await get(app), 'automations');
    expect(on).toMatchObject({ state: 'ready', summary: '1 of 1 schedule on', missing: null });
    expect(on.facts.find((f) => f.label === 'Next run')?.value).not.toBe('none');
    app.services.schedules.store.update(schedule.id, { enabled: false, disabledReason: 'Failed 3 times in a row' });
    expect(layer(await get(app), 'automations')).toMatchObject({ state: 'attention', missing: expect.stringContaining('turned off after failures: Morning brief') });

    // the figures: the scheduled run, the usage and the knowledge per project
    const a = (await app.json<DashboardActivity>('/api/dashboard/activity?range=today')).body;
    expect(a.unit).toBe('hour');
    expect(a.schedules).toMatchObject([{ title: 'Morning brief', projectName: 'Alpha', off: expect.stringContaining('Failed 3 times'), runs: [{ outcome: 'passed' }] }]);
    const cost = a.usage.series.flatMap((x) => x.cost).reduce<number>((n, v) => n + (v ?? 0), 0);
    expect(cost).toBeCloseTo(0.5);
    expect(a.usage.series.flatMap((x) => x.fresh).reduce((n, v) => n + v, 0)).toBe(20);
    expect(a.sessions.evidence).toMatchObject({ finished: 2, failedCommand: 1 });
    expect(a.knowledge.map((k) => k.projectName).sort()).toEqual(['Alpha', 'Beta']);
    expect(a.knowledge[0]).toMatchObject({ files: 0, passages: 0, semantic: null, media: { ocr: 0, transcribed: 0, skipped: 0 } });
    const d = await get(app);
    expect(d.chain.ok).toBe(true);
    expect(d.briefProjects.map((p) => p.name).sort()).toEqual(['Alpha', 'Beta']);
  });

  it('says a runtime that reported no cost did not report it, rather than showing zero', async () => {
    const quiet = scriptedProvider('claude', async (ctx) => { ctx.emit({ kind: 'init', providerSessionId: 'q' }); ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); }, { modes: MODES, defaultMode: 'plan' });
    const app = makeApp({}, [quiet]);
    const p = await project(app, { name: 'Quiet' });
    const started = await send<{ session: { id: string } }>(app, '/api/sessions', { projectId: p.id, provider: 'claude', prompt: 'hi', mode: 'plan' });
    await waitFor(async () => app.sessions.get(started.body.session.id)?.status === 'completed');
    const { usage } = (await app.json<DashboardActivity>('/api/dashboard/activity?range=today')).body;
    expect(usage.costMissing).toEqual(['claude']);
    expect(usage.series[0].cost.every((c) => c === null)).toBe(true);
  });
});

describe('GET /api/dashboard/activity and /api/dashboard/sessions', () => {
  it('answers each range with its buckets, one project or all, refuses what it does not know, and caps the drill list', async () => {
    let release: (() => void) | null = null;
    const held = scriptedProvider('claude', async (ctx) => {
      ctx.emit({ kind: 'init', providerSessionId: `h-${Math.random()}`, model: 'm1' });
      if (ctx.prompt.includes('HOLD')) await new Promise<void>((resolve) => { release = resolve; });
      ctx.emit({ kind: 'result', ok: true, subtype: 'success', costUsd: 0.1, usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 10 } });
    }, { modes: MODES, defaultMode: 'plan' });
    const app = makeApp({ ACC_DASHBOARD_DRILL_ROWS: '2' }, [held]);
    const alpha = await project(app, { name: 'Alpha' });
    const beta = await project(app, { name: 'Beta' });
    const start = async (p: Project, prompt: string) => (await send<{ session: { id: string } }>(app, '/api/sessions', { projectId: p.id, provider: 'claude', prompt, mode: 'plan' })).body.session.id;
    for (const p of [alpha, alpha, beta]) { const id = await start(p, 'go'); await waitFor(async () => app.sessions.get(id)?.status === 'completed'); }

    const activity = async (q = '') => (await app.json<DashboardActivity>(`/api/dashboard/activity${q}`)).body;
    for (const [range, unit, n] of [['today', 'hour', [23, 24, 25]], ['7d', 'day', [7]], ['30d', 'day', [30]], ['90d', 'week', [13]]] as const) {
      const a = await activity(`?range=${range}`);
      expect(a.unit).toBe(unit);
      expect(n).toContain(a.buckets.length);
      expect(Date.parse(a.end)).toBeGreaterThan(Date.now());
      expect(a.usage.from).not.toBeNull();
    }
    const all = await activity('?range=today');
    expect(all.sessions.ended.completed.reduce((x, y) => x + y, 0)).toBe(3);
    expect(all.projects.map((c) => [c.label, c.sessions])).toEqual([['Alpha', 2], ['Beta', 1]]);
    expect(all.usage.series[0]).toMatchObject({ provider: 'claude', model: 'm1', costReported: true });
    expect(all.usage.series[0].cached.reduce((x, y) => x + y, 0)).toBe(180);
    const one = await activity(`?range=today&projectId=${beta.id}`);
    expect(one.projectId).toBe(beta.id);
    expect(one.sessions.ended.completed.reduce((x, y) => x + y, 0)).toBe(1);
    expect(one.projects).toEqual([]);
    expect(one.knowledge.map((k) => k.projectName)).toEqual(['Beta']);
    expect(JSON.stringify(all)).not.toMatch(/"go"|prompt/);

    expect((await app.request('/api/dashboard/activity?range=year')).status).toBe(400);
    expect((await app.request('/api/dashboard/activity?projectId=nope')).status).toBe(404);
    expect((await app.request('/api/dashboard/sessions?from=x&to=y')).status).toBe(400);
    const from = all.buckets[0];
    const drill = (await app.json<DashboardDrillResponse>(`/api/dashboard/sessions?kind=ended&status=completed&from=${encodeURIComponent(from)}&to=${encodeURIComponent(all.end)}`)).body;
    expect(drill.total).toBe(3);
    expect(drill.rows).toHaveLength(2);
    expect(drill.rows[0]).toMatchObject({ status: 'completed', costUsd: 0.1, tokens: 50, cached: 60, model: 'm1' });

    // A session that ends changes what the next request counts: the cached digest of its record is read again.
    const id = await start(alpha, 'HOLD');
    // The provider sets release only once it reaches the hold; releasing earlier would leave the session held.
    await waitFor(async () => release !== null && (await activity('?range=today')).now.running === 1);
    expect((await activity('?range=today')).sessions.ended.completed.reduce((x, y) => x + y, 0)).toBe(3);
    release!();
    await waitFor(async () => app.sessions.get(id)?.status === 'completed');
    const after = await activity('?range=today');
    expect(after.now.running).toBe(0);
    expect(after.sessions.ended.completed.reduce((x, y) => x + y, 0)).toBe(4);
  });
});
