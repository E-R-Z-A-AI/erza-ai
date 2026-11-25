import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArtifactsResponse, FoldersResponse, HomeExtrasResponse, HomeResponse, McpCatalogResponse, McpConnection, McpConnectionResponse, McpConnectionsResponse, Project, ProjectListItem, ProjectMcpResponse, ProjectSkillsResponse, SessionResponse, SkillResponse, SkillsResponse, WorkspaceResponse } from '../../contracts/api.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { plainRepo, removeTree, tempDir } from '../support/fixture.ts';
import { httpFixture, stdioFixture, writeClaudeConfig, writeSkill } from '../support/library.ts';
import { scriptedProvider } from '../support/providers.ts';

const dirs: string[] = [];
const stops: (() => void)[] = [];
afterAll(() => { for (const stop of stops) stop(); for (const d of dirs) removeTree(d); });
const temp = (prefix: string) => { const d = tempDir(prefix); dirs.push(d); return d; };
const repo = () => { const r = plainRepo('personal'); dirs.push(r); return r; };

const post = <T>(app: TestApp, url: string, body?: unknown, method = 'POST') => app.json<T>(url, { method, body: body ?? {} });
const register = async (app: TestApp, folder: string) => (await post<{ project: Project }>(app, '/api/projects', { path: folder })).body.project;
const ended = (app: TestApp, id: string) => waitFor(async () => { const s = (await app.json<SessionResponse>(`/api/sessions/${id}`)).body.session; return !['starting', 'running', 'awaiting-approval', 'cancelling'].includes(s.status) && s; });
const finish = (ctx: TurnContext) => ctx.emit({ kind: 'result', ok: true, subtype: 'success' });

describe('the personal workspace and general projects', () => {
  it('serves one personal workspace with a stable id that survives a restart', async () => {
    const data = temp('ws');
    const first = (await makeApp({}, [], data).json<WorkspaceResponse>('/api/workspace')).body;
    expect(first.workspace).toMatchObject({ name: 'Personal', kind: 'personal' });
    expect(first.workspace.id).toMatch(/^ws_/);
    expect((await makeApp({}, [], data).json<WorkspaceResponse>('/api/workspace')).body.workspace.id).toBe(first.workspace.id);
  });

  it('creates a general project from a name, with no git, PowerShell or harness on the machine', async () => {
    const nowhere = path.join(temp('tools'), 'missing');
    const app = makeApp({ ACC_GIT: nowhere, ACC_PWSH: nowhere }, []);
    const created = await post<{ project: Project }>(app, '/api/projects', { name: 'بحث السوق / Market research', description: 'Compare three vendors.', goals: 'A one-page recommendation.' });
    expect(created.status).toBe(201);
    const p = created.body.project;
    expect(p).toMatchObject({ kind: 'general', name: 'بحث السوق / Market research', description: 'Compare three vendors.', enabledSkills: [], items: [] });
    expect(fs.statSync(p.path).isDirectory()).toBe(true);
    expect(path.dirname(p.path)).toBe(fs.realpathSync.native(app.config.projectsHome));
    expect(p.workspaceId).toBe((await app.json<WorkspaceResponse>('/api/workspace')).body.workspace.id);

    const listed = (await app.json<{ projects: ProjectListItem[] }>('/api/projects')).body.projects[0];
    expect(listed).toMatchObject({ id: p.id, exists: true, git: null, harness: null, report: null });

    // A second project of the same name gets its own folder; nothing is overwritten.
    const twin = (await post<{ project: Project }>(app, '/api/projects', { name: 'بحث السوق / Market research' })).body.project;
    expect(twin.path).not.toBe(p.path);
    expect((await post(app, '/api/projects', {})).status).toBe(400);
    expect((await post(app, '/api/projects', { name: 'x'.repeat(500) })).status).toBe(400);
  });

  it('creates a general project in a chosen location and remembers the choice', async () => {
    const app = makeApp({}, []);
    const chosen = path.join(temp('place'), 'not', 'there', 'yet');
    const p = (await post<{ project: Project }>(app, '/api/projects', { name: 'Notes', home: chosen })).body.project;
    const real = fs.realpathSync.native(chosen);
    expect(path.dirname(p.path)).toBe(real);
    expect((await app.json<WorkspaceResponse>('/api/workspace')).body.projectsHome).toBe(real);
    const next = (await post<{ project: Project }>(app, '/api/projects', { name: 'More notes' })).body.project;
    expect(path.dirname(next.path)).toBe(real);
    expect((await post(app, '/api/projects', { name: 'x', home: 'relative/place' })).status).toBe(400);
    expect((await post(app, '/api/projects', { name: 'x', home: 5 })).status).toBe(400);
  });

  it('lists the folders of a location for the folder browser, and nothing but folders', async () => {
    const app = makeApp({}, []);
    const root = temp('browse');
    fs.mkdirSync(path.join(root, 'repo', '.git'), { recursive: true });
    fs.mkdirSync(path.join(root, 'notes'));
    fs.writeFileSync(path.join(root, 'file.txt'), 'x');
    const at = (folder: string) => app.json<FoldersResponse>(`/api/folders?path=${encodeURIComponent(folder)}`);
    const listed = (await at(root)).body;
    expect(listed.folders.map((f) => [f.name, f.git])).toEqual([['notes', false], ['repo', true]]);
    expect(listed.parent).toBe(path.dirname(listed.path));
    expect(listed.roots.length).toBeGreaterThan(0);
    // A location that does not exist yet opens at its nearest existing parent.
    expect((await at(path.join(root, 'absent', 'deeper'))).body.path).toBe(listed.path);
    expect((await at('relative')).status).toBe(400);
    expect((await app.request('/api/folders', { token: null })).status).toBe(401);
  });

  it('keeps items, description and kind with the project, and validates what it is given', async () => {
    const app = makeApp({}, []);
    const p = (await post<{ project: Project }>(app, '/api/projects', { name: 'Plan' })).body.project;
    const withItem = (await post<{ project: Project }>(app, `/api/projects/${p.id}/items`, { text: 'Draft the outline' })).body.project;
    const item = withItem.items[0];
    expect(item).toMatchObject({ text: 'Draft the outline', done: false });
    expect((await post<{ project: Project }>(app, `/api/projects/${p.id}/items/${item.id}`, { done: true }, 'PATCH')).body.project.items[0].done).toBe(true);
    expect((await post(app, `/api/projects/${p.id}/items/${item.id}`, { done: 'yes' }, 'PATCH')).status).toBe(400);
    expect((await post(app, `/api/projects/${p.id}/items/nope`, { done: true }, 'PATCH')).status).toBe(404);
    expect((await post(app, `/api/projects/${p.id}/items`, { text: '  ' })).status).toBe(400);
    expect((await post<{ project: Project }>(app, `/api/projects/${p.id}`, { goals: 'Ship it', kind: 'software' }, 'PATCH')).body.project).toMatchObject({ goals: 'Ship it', kind: 'software' });
    expect((await post(app, `/api/projects/${p.id}`, { kind: 'team' }, 'PATCH')).status).toBe(400);
    expect((await app.json<{ project: Project }>(`/api/projects/${p.id}/items/${item.id}`, { method: 'DELETE' })).body.project.items).toEqual([]);
    // A second bridge over the same data reads back exactly what was stored.
    expect(makeApp({}, [], app.config.dataDir).registry.get(p.id)).toMatchObject({ goals: 'Ship it', kind: 'software', items: [] });
  });

  it('reads a registry written before workspaces existed as software projects of the personal workspace', async () => {
    const data = temp('old');
    const folder = repo();
    fs.writeFileSync(path.join(data, 'projects.json'), JSON.stringify({ projects: [{ id: 'abc', path: folder, name: 'old', addedAt: '2026-01-01T00:00:00Z' }] }));
    const app = makeApp({}, [], data);
    const ws = (await app.json<WorkspaceResponse>('/api/workspace')).body.workspace.id;
    expect(app.registry.list()).toMatchObject([{ id: 'abc', kind: 'software', workspaceId: ws, items: [], enabledSkills: [], enabledMcp: [], description: '' }]);
    expect(app.registry.recovered).toBeNull();
    expect(app.registry.list('ws_someone_else')).toEqual([]);
  });

  it('registers a folder without git as a general project and one with git as software', async () => {
    const app = makeApp({}, []);
    expect((await register(app, temp('loose'))).kind).toBe('general');
    expect((await register(app, repo())).kind).toBe('software');
  });
});

describe('the skills library', () => {
  const roots = temp('skills');
  const userRoot = path.join(roots, 'user');
  const pluginPath = path.join(roots, 'plugin-install');
  const manifest = path.join(roots, 'installed_plugins.json');
  writeSkill(userRoot, 'report-writer', { name: 'report-writer', description: '"Write a short report from notes."', license: 'MIT', compatibility: 'Needs a shell' }, 'Write three paragraphs.\n', { 'scripts/build.py': 'print(1)\n', 'references/style.md': '# style\n' });
  writeSkill(userRoot, 'folded', { name: 'folded', description: '>\n  First line\n  second line', metadata: '\n  category: writing\n  author: me' });
  writeSkill(path.join(userRoot, '.system'), 'nested', { name: 'nested-skill', description: 'Lives one folder down.' });
  writeSkill(path.join(pluginPath, 'skills'), 'lint', { name: 'lint', description: 'Lint the code.' });
  fs.writeFileSync(manifest, JSON.stringify({ version: 2, plugins: { 'quality@market': [{ scope: 'user', installPath: pluginPath }] } }));
  const env = { ACC_SKILL_ROOTS: userRoot, ACC_PLUGIN_MANIFEST: manifest, ACC_SKILL_CACHE_MS: '600000' };

  it('finds standard skills in personal folders, installed plugins and project repositories', async () => {
    const app = makeApp(env, []);
    const folder = repo();
    writeSkill(path.join(folder, '.claude', 'skills'), 'deploy', { name: 'deploy', description: 'Deploy this repository.' });
    const project = await register(app, folder);
    const all = (await app.json<SkillsResponse>('/api/skills?rescan=1')).body;
    expect(all.skills.map((s) => [s.name, s.scope, s.collection])).toEqual([
      ['deploy', 'project', project.name], ['folded', 'user', 'writing'], ['lint', 'plugin', 'quality'],
      ['nested-skill', 'user', expect.stringContaining('user')], ['report-writer', 'user', expect.stringContaining('user')],
    ]);
    expect(all.skills.find((s) => s.name === 'folded')?.description).toBe('First line second line');
    expect(all.scopes).toEqual([{ value: 'user', count: 3 }, { value: 'plugin', count: 1 }, { value: 'project', count: 1 }]);
    expect((await app.json<SkillsResponse>('/api/skills?q=short+report')).body.skills.map((s) => s.name)).toEqual(['report-writer']);
    expect((await app.json<SkillsResponse>('/api/skills?scope=plugin')).body.skills.map((s) => s.name)).toEqual(['lint']);
    expect((await app.json<SkillsResponse>('/api/skills?collection=writing')).body.total).toBe(1);
  });

  it('lists only the head of each file, and reads body and bundled files when one skill is opened', async () => {
    const app = makeApp(env, []);
    const list = (await app.json<SkillsResponse>('/api/skills')).body;
    expect(JSON.stringify(list)).not.toContain('Write three paragraphs');
    const id = list.skills.find((s) => s.name === 'report-writer')!.id;
    const { skill } = (await app.json<SkillResponse>(`/api/skills/${id}`)).body;
    expect(skill).toMatchObject({ body: 'Write three paragraphs.\n', license: 'MIT', compatibility: 'Needs a shell', truncated: false, filesTruncated: false });
    expect(skill.files).toEqual([{ path: 'references/style.md', kind: 'reference', bytes: 8 }, { path: 'scripts/build.py', kind: 'script', bytes: 9 }]);
    expect((await app.json('/api/skills/0000000000000000')).status).toBe(404);
  });

  it('picks up a skill added later without any change to the app, once rescanned', async () => {
    const app = makeApp(env, []);
    expect((await app.json<SkillsResponse>('/api/skills?q=brand-new')).body.total).toBe(0);
    writeSkill(userRoot, 'brand-new', { name: 'brand-new', description: 'Added while the bridge runs.' });
    expect((await app.json<SkillsResponse>('/api/skills?q=brand-new')).body.total).toBe(0);
    expect((await app.json<SkillsResponse>('/api/skills?q=brand-new&rescan=1')).body.total).toBe(1);
  });

  it('enables a skill for a project and gives a session its name, purpose and file, not its body', async () => {
    let seen = '';
    const spy = scriptedProvider('spy', async (ctx) => { seen = ctx.prompt; finish(ctx); });
    const app = makeApp(env, [spy]);
    const project = (await post<{ project: Project }>(app, '/api/projects', { name: 'Notes', description: 'Weekly notes.' })).body.project;
    await post(app, `/api/projects/${project.id}/items`, { text: 'Summarise week 12' });
    const skill = (await app.json<SkillsResponse>('/api/skills?q=report-writer')).body.skills[0];
    const enabled = await post<ProjectSkillsResponse>(app, `/api/projects/${project.id}/skills/${skill.id}`, { enabled: true }, 'PUT');
    expect(enabled.body.skills.map((s) => s.name)).toEqual(['report-writer']);
    expect((await post(app, `/api/projects/${project.id}/skills/${skill.id}`, { enabled: 'yes' }, 'PUT')).status).toBe(400);
    expect((await post(app, `/api/projects/${project.id}/skills/ffffffffffffffff`, { enabled: true }, 'PUT')).status).toBe(404);
    expect((await app.json<SkillsResponse>(`/api/skills?project=${project.id}`)).body.skills.map((s) => s.name)).toEqual(['report-writer']);

    const started = await post<SessionResponse>(app, '/api/sessions', { projectId: project.id, provider: 'spy', prompt: 'Write the weekly report' });
    const session = await ended(app, started.body.session.id);
    expect(session.title).toBe('Write the weekly report');
    expect(session.capabilities).toEqual({ context: true, skills: [{ id: skill.id, name: 'report-writer', path: skill.path, how: 'listed' }], mcp: [], mcpSkipped: null, stage: null, skillsRestricted: false, runtimeMcp: false });
    expect(seen).toContain('About this project: Weekly notes.');
    expect(seen).toContain('- Summarise week 12');
    expect(seen).toContain(`- report-writer: Write a short report from notes. (instructions: ${skill.path})`);
    expect(seen).not.toContain('Write three paragraphs');
    expect(seen.endsWith('Write the weekly report')).toBe(true);

    // Disabled again: the next session is told nothing about it. A skill that vanished is reported, not offered.
    await post(app, `/api/projects/${project.id}/skills/${skill.id}`, { enabled: false }, 'PUT');
    expect((await app.json<ProjectSkillsResponse>(`/api/projects/${project.id}/skills`)).body).toEqual({ skills: [], missing: [] });
    app.registry.setEnabled(project.id, 'enabledSkills', 'gone000000000000', true);
    expect((await app.json<ProjectSkillsResponse>(`/api/projects/${project.id}/skills`)).body.missing).toEqual(['gone000000000000']);
  });

  it("keeps a repository's skill to that repository", async () => {
    const app = makeApp(env, []);
    const owner = repo();
    writeSkill(path.join(owner, '.agents', 'skills'), 'local-only', { name: 'local-only', description: 'x' });
    await register(app, owner);
    const other = await register(app, repo());
    const skill = (await app.json<SkillsResponse>('/api/skills?q=local-only&rescan=1')).body.skills[0];
    expect((await post(app, `/api/projects/${other.id}/skills/${skill.id}`, { enabled: true }, 'PUT')).status).toBe(409);
  });
});

describe('MCP connections', () => {
  const SECRET = 'fixture-secret-value-9731';
  const claudeConfig = path.join(temp('mcp'), 'claude.json');
  writeClaudeConfig(claudeConfig, { fixture: { ...stdioFixture('alpha'), env: { FIXTURE_MARKER: 'alpha', FIXTURE_API_KEY: SECRET } }, broken: { command: path.join(path.dirname(claudeConfig), 'no-such-server'), args: ['--api-key', SECRET, `--token=${SECRET}`] } });
  const env = { ACC_CLAUDE_CONFIG: claudeConfig, ACC_MCP_TEST_TIMEOUT_MS: '15000' };
  const byName = (list: McpConnection[], name: string) => list.find((c) => c.name === name)!;

  it('discovers configured servers and never sends a secret value to the page', async () => {
    const app = makeApp(env, []);
    const response = await app.json<McpConnectionsResponse>('/api/mcp/connections');
    expect(response.body.connections.filter((c) => !c.origins.includes('ERZA tools (built in)')).map((c) => c.name)).toEqual(['broken', 'fixture']);
    expect(byName(response.body.connections, 'fixture')).toMatchObject({ origins: ['Claude Code'], transport: 'stdio', secretKeys: ['FIXTURE_API_KEY', 'FIXTURE_MARKER'], needsTrust: false, removable: false, health: { state: 'untested' } });
    expect(byName(response.body.connections, 'broken').target).toBe('no-such-server --api-key ••• --token=•••');
    expect(JSON.stringify(response.body)).not.toContain(SECRET);
  });

  it('really connects to a configured server, lists its tools, and reports one that cannot start', async () => {
    const app = makeApp(env, []);
    const list = (await app.json<McpConnectionsResponse>('/api/mcp/connections')).body.connections;
    const ok = (await post<McpConnectionResponse>(app, `/api/mcp/connections/${byName(list, 'fixture').id}/test`)).body.connection;
    expect(ok.health).toMatchObject({ state: 'connected', server: 'acc-fixture 1.0.0', error: null, tools: [{ name: 'echo_marker', description: 'Returns the given word prefixed with the server marker.' }] });
    const bad = (await post<McpConnectionResponse>(app, `/api/mcp/connections/${byName(list, 'broken').id}/test`)).body.connection;
    expect(bad.health.state).toBe('failed');
    expect(bad.health.error).toBeTruthy();
    expect(JSON.stringify(bad)).not.toContain(SECRET);
    const home = (await app.json<HomeExtrasResponse>('/api/home/extras')).body;
    expect(home.mcp).toEqual({ total: 2, connected: 1, failed: 1, untested: 0 });
  });

  it('adds only remote servers here, keeps their header values out of every answer, and tells sign-in apart from failure', async () => {
    const server = await httpFixture('letmein');
    stops.push(server.stop);
    const app = makeApp(env, []);
    for (const bad of [{ name: 'x', url: 'file:///etc/passwd' }, { name: 'x', url: 'not a url' }, { name: 'bad name!', url: server.url }, { name: 'x', url: server.url, headers: { 'Bad Header': 'v' } }, { name: 'x', command: 'calc.exe' }]) {
      expect((await post(app, '/api/mcp/connections', bad)).status).toBe(400);
    }
    const added = await post<McpConnectionResponse>(app, '/api/mcp/connections', { name: 'remote', url: server.url, headers: { Authorization: 'Bearer letmein' } });
    expect(added.status).toBe(201);
    expect(added.body.connection).toMatchObject({ origins: ['Added here'], transport: 'http', secretKeys: ['Authorization'], removable: true });
    expect(JSON.stringify(added.body)).not.toContain('letmein');
    expect(fs.readFileSync(path.join(app.config.dataDir, 'mcp-connections.json'), 'utf8')).not.toContain('letmein');
    expect((await post<McpConnectionResponse>(app, `/api/mcp/connections/${added.body.connection.id}/test`)).body.connection.health).toMatchObject({ state: 'connected', tools: [{ name: 'echo_marker' }] });
    expect((await post(app, '/api/mcp/connections', { name: 'remote', url: server.url })).status).toBe(409);

    const locked = (await post<McpConnectionResponse>(app, '/api/mcp/connections', { name: 'locked', url: server.url, headers: { Authorization: 'Bearer wrong' } })).body.connection;
    expect((await post<McpConnectionResponse>(app, `/api/mcp/connections/${locked.id}/test`)).body.connection.health.state).toBe('needs-auth');

    // Survives a restart with its secret, and is removed with it.
    const again = makeApp(env, [], app.config.dataDir);
    expect((await post<McpConnectionResponse>(again, `/api/mcp/connections/${added.body.connection.id}/test`)).body.connection.health.state).toBe('connected');
    expect((await again.json(`/api/mcp/connections/${added.body.connection.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(fs.readFileSync(path.join(app.config.dataDir, 'mcp-secrets.json'), 'utf8')).not.toContain('letmein');
    const fixtureId = byName((await again.json<McpConnectionsResponse>('/api/mcp/connections')).body.connections, 'fixture').id;
    expect((await again.json(`/api/mcp/connections/${fixtureId}`, { method: 'DELETE' })).status).toBe(409);
  });

  it("does not start a repository's own server until it has been trusted", async () => {
    const app = makeApp(env, []);
    const folder = repo();
    fs.writeFileSync(path.join(folder, '.mcp.json'), JSON.stringify({ mcpServers: { 'repo-tool': stdioFixture('from-repo') } }));
    const project = await register(app, folder);
    const found = byName((await app.json<McpConnectionsResponse>('/api/mcp/connections?rescan=1')).body.connections, 'repo-tool');
    expect(found).toMatchObject({ origins: ['This repository'], needsTrust: true, projectId: project.id });
    expect((await post(app, `/api/mcp/connections/${found.id}/test`)).status).toBe(409);
    expect((await post(app, `/api/projects/${project.id}/mcp/${found.id}`, { enabled: true }, 'PUT')).status).toBe(409);
    expect((await post<McpConnectionResponse>(app, `/api/mcp/connections/${found.id}/trust`)).body.connection.needsTrust).toBe(false);
    expect((await post<McpConnectionResponse>(app, `/api/mcp/connections/${found.id}/test`)).body.connection.health.state).toBe('connected');
    const other = await register(app, repo());
    expect((await post(app, `/api/projects/${other.id}/mcp/${found.id}`, { enabled: true }, 'PUT')).status).toBe(409);
  });

  it('hands an enabled connection to a session with its real settings, on every turn, and says so when a runtime cannot take it', async () => {
    const turns: TurnContext['mcpServers'][] = [];
    const taker = scriptedProvider('taker', async (ctx) => { turns.push(ctx.mcpServers); ctx.emit({ kind: 'init', providerSessionId: 't-1' }); finish(ctx); }, { capabilities: { approvals: false, resume: true, cancel: true, hookEvents: false, mcp: true } });
    const plain = scriptedProvider('plain', async (ctx) => { turns.push(ctx.mcpServers); finish(ctx); }, { name: 'Plain' });
    const app = makeApp(env, [taker, plain]);
    const project = (await post<{ project: Project }>(app, '/api/projects', { name: 'Tools' })).body.project;
    const fixture = byName((await app.json<McpConnectionsResponse>('/api/mcp/connections')).body.connections, 'fixture');
    const enabled = await post<ProjectMcpResponse>(app, `/api/projects/${project.id}/mcp/${fixture.id}`, { enabled: true }, 'PUT');
    expect(enabled.body.connections.map((c) => c.name)).toEqual(['fixture']);

    const first = await ended(app, (await post<SessionResponse>(app, '/api/sessions', { projectId: project.id, provider: 'taker', prompt: 'go' })).body.session.id);
    expect(first.capabilities).toMatchObject({ mcp: [{ id: fixture.id, name: 'fixture' }], mcpSkipped: null });
    expect(turns[0]).toEqual([{ name: 'fixture', transport: 'stdio', command: process.execPath, args: [expect.stringContaining('mcp-server.mjs')], env: { FIXTURE_MARKER: 'alpha', FIXTURE_API_KEY: SECRET } }]);
    expect(JSON.stringify(first)).not.toContain(SECRET);
    await post(app, `/api/sessions/${first.id}/continue`, { prompt: 'again' });
    await waitFor(async () => turns.length === 2);
    expect(turns[1]).toEqual(turns[0]);

    const skipped = await ended(app, (await post<SessionResponse>(app, '/api/sessions', { projectId: project.id, provider: 'plain', prompt: 'go' })).body.session.id);
    expect(turns[2]).toEqual([]);
    expect(skipped.capabilities).toMatchObject({ mcp: [], mcpSkipped: expect.stringMatching(/Plain does not take MCP connections/) });
  });

  it('keeps a searchable catalog of server definitions, and stays usable when the registry cannot be reached', async () => {
    const app = makeApp(env, []);
    expect((await post(app, '/api/mcp/catalog', { name: '' })).status).toBe(400);
    expect((await post(app, '/api/mcp/catalog', { name: 'x', remoteUrl: 'javascript:alert(1)' })).status).toBe(400);
    const saved = (await post<{ entry: { id: string } }>(app, '/api/mcp/catalog', { name: 'docs-server', description: 'Search the docs', remoteUrl: 'https://mcp.example.com/mcp' })).body.entry;
    const found = (await app.json<McpCatalogResponse>('/api/mcp/catalog?q=search+docs')).body;
    expect(found).toMatchObject({ total: 1, next: null, error: null, entries: [{ name: 'docs-server', source: 'local', transports: ['http'], remoteUrl: 'https://mcp.example.com/mcp' }] });
    const offline = (await app.json<McpCatalogResponse>('/api/mcp/catalog?source=registry&q=github')).body;
    expect(offline.entries).toEqual([]);
    expect(offline.error).toMatch(/could not be read/);
    expect((await app.json(`/api/mcp/catalog/${encodeURIComponent(saved.id)}`, { method: 'DELETE' })).status).toBe(200);
    expect(makeApp(env, [], app.config.dataDir).services.catalog.searchLocal('', 0).total).toBe(0);
  });
});

describe('artifacts', () => {
  it('a session that writes again in a later turn is read again, not served from the first answer', async () => {
    let turn = 0;
    const writer = scriptedProvider('rewriter', async (ctx) => {
      turn += 1;
      const file = `turn-${turn}.md`;
      ctx.emit({ kind: 'init', providerSessionId: 'rw-1' });
      ctx.emit({ kind: 'tool', phase: 'call', toolId: `w${turn}`, name: 'Write', summary: file, paths: [file] });
      fs.writeFileSync(path.join(ctx.root, file), 'x');
      ctx.emit({ kind: 'tool', phase: 'result', toolId: `w${turn}`, name: '', summary: '', isError: false, output: 'ok' });
      finish(ctx);
    }, { capabilities: { approvals: false, resume: true, cancel: true, hookEvents: false } });
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ACC_PROVENANCE_TOLERANCE_MS: '200' }, [writer]);
    const project = (await post<{ project: Project }>(app, '/api/projects', { name: 'Twice' })).body.project;
    const agentFiles = async () => (await app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts?origin=agent`)).body.artifacts.map((a) => a.path).sort();
    const id = (await post<SessionResponse>(app, '/api/sessions', { projectId: project.id, provider: 'rewriter', prompt: 'first' })).body.session.id;
    await ended(app, id);
    expect(await agentFiles()).toEqual(['turn-1.md']);
    await post(app, `/api/sessions/${id}/continue`, { prompt: 'again' });
    await waitFor(async () => (await app.json<SessionResponse>(`/api/sessions/${id}`)).body.session.turn === 2);
    await ended(app, id);
    expect(await agentFiles()).toEqual(['turn-1.md', 'turn-2.md']);
  });

  it('a fresh listing skips the short listing cache, so Refresh shows a file written a moment ago', async () => {
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '600000' });
    const project = (await post<{ project: Project }>(app, '/api/projects', { name: 'Cached' })).body.project;
    const total = async (q = '') => (await app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts${q}`)).body.total;
    const before = await total();
    fs.writeFileSync(path.join(project.path, 'just-now.md'), 'x');
    expect(await total()).toBe(before);
    expect(await total('?fresh=1')).toBe(before + 1);
    expect(await total()).toBe(before + 1);
  });

  it('lists what is in the project folder, newest first, without credentials or dependency folders', async () => {
    const writer = scriptedProvider('writer', async (ctx) => {
      // One file written behind the record's back, one reported by a file tool, one reported and then changed again later.
      fs.writeFileSync(path.join(ctx.root, 'report.md'), '# Findings\n');
      for (const [id, name] of [['t1', 'tooled.md'], ['t2', 'rewritten.md']]) {
        ctx.emit({ kind: 'tool', phase: 'call', toolId: id, name: 'Write', summary: name, paths: [path.join(ctx.root, name)] });
        fs.writeFileSync(path.join(ctx.root, name), `# ${name}\n`);
        ctx.emit({ kind: 'tool', phase: 'result', toolId: id, name: '', summary: '', output: 'ok' });
      }
      ctx.emit({ kind: 'tool', phase: 'call', toolId: 't3', name: 'Write', summary: 'failed.md', paths: [path.join(ctx.root, 'failed.md')] });
      fs.writeFileSync(path.join(ctx.root, 'failed.md'), 'x');
      ctx.emit({ kind: 'tool', phase: 'result', toolId: 't3', name: '', summary: '', isError: true, output: 'refused' });
      finish(ctx);
    });
    const app = makeApp({ ACC_ARTIFACT_CACHE_MS: '1', ACC_PROVENANCE_TOLERANCE_MS: '200' }, [writer]);
    const project = (await post<{ project: Project }>(app, '/api/projects', { name: 'Research' })).body.project;
    const put = (rel: string, text: string, ageMs: number) => {
      const file = path.join(project.path, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
      const at = new Date(Date.now() - ageMs);
      fs.utimesSync(file, at, at);
    };
    put('notes/old.txt', 'old', 3_600_000);
    put('data.csv', 'a,b\n', 1_800_000);
    put('archive/ancient.md', '# ancient', 3 * 86_400_000);
    put('.env', 'TOKEN=abc', 1_000);
    put('keys/id_rsa', 'key', 1_000);
    put('node_modules/pkg/index.js', 'x', 1_000);
    put('.git/config', 'x', 1_000);
    put('picture.png', '\x89PNG', 900_000);

    const session = await ended(app, (await post<SessionResponse>(app, '/api/sessions', { projectId: project.id, provider: 'writer', prompt: 'Write the findings' })).body.session.id);
    await new Promise((r) => setTimeout(r, 500));
    fs.writeFileSync(path.join(project.path, 'rewritten.md'), '# changed by someone else\n');
    const list = (await app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts`)).body;
    const origin = (p: string) => list.artifacts.find((a) => a.path === p)?.origin;
    const written = { id: session.id, title: 'Write the findings' };
    expect(list.artifacts[0].path).toBe('rewritten.md');
    expect(list.artifacts.map((a) => a.path).slice(-4)).toEqual(['picture.png', 'data.csv', 'notes/old.txt', 'archive/ancient.md']);
    expect(origin('tooled.md')).toEqual({ kind: 'agent', session: written, tool: 'Write' });
    expect(origin('report.md')).toEqual({ kind: 'during-session', session: written, tool: null });
    expect(origin('failed.md')).toEqual({ kind: 'during-session', session: written, tool: null });
    expect(origin('rewritten.md')).toEqual({ kind: 'recent', session: null, tool: null });
    expect(origin('notes/old.txt')?.kind).toBe('recent');
    expect(origin('archive/ancient.md')?.kind).toBe('unknown');
    expect(list.artifacts.find((a) => a.path === 'picture.png')?.previewable).toBe(false);
    expect(list).toMatchObject({ total: 8, truncated: false });
    expect((await app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts?origin=agent`)).body.artifacts.map((a) => a.path)).toEqual(['tooled.md']);
    expect((await app.json(`/api/projects/${project.id}/artifacts?origin=proven`)).status).toBe(400);
    expect((await app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts?q=notes`)).body.artifacts.map((a) => a.path)).toEqual(['notes/old.txt']);
    expect((await app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts?type=csv`)).body.total).toBe(1);
    const bySize = (await app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts?sort=size`)).body.artifacts;
    expect(bySize[0].path).toBe('rewritten.md');
    expect(bySize.map((a) => a.bytes)).toEqual(bySize.map((a) => a.bytes).sort((a, b) => b - a));
    const byName = (await app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts?sort=name`)).body.artifacts.map((a) => a.path);
    expect(byName).toEqual([...byName].sort((a, b) => a.localeCompare(b)));
    expect((await app.json(`/api/projects/${project.id}/artifacts?sort=biggest`)).status).toBe(400);

    const open = (rel: string) => app.json<{ text?: string; error?: string; redacted?: number }>(`/api/projects/${project.id}/artifact?path=${encodeURIComponent(rel)}`);
    expect((await open('report.md')).body.text).toBe('# Findings\n');
    expect((await open('notes\\old.txt')).body.text).toBe('old');
    for (const refused of ['.env', 'keys/id_rsa', 'picture.png', '../outside.md', 'C:\\Windows\\win.ini', '/etc/passwd.txt', '']) expect((await open(refused)).status, refused).toBe(400);
    expect((await open('missing.md')).status).toBe(404);

    const home = (await app.json<HomeResponse>('/api/home')).body;
    expect(home.sessions.recent[0]).toMatchObject({ id: session.id, status: 'completed', failure: null });
    expect(home.sessions.recent[0].eventCount).toBeGreaterThan(2);
    expect(home.projects[0]).toMatchObject({ openItems: 0, lastActivity: session.updatedAt });
  });

  it('hides values that look like secrets in a preview, and says how many', async () => {
    const app = makeApp({}, []);
    const project = (await post<{ project: Project }>(app, '/api/projects', { name: 'Leaky' })).body.project;
    const body = ['# Settings', 'api_key = "abcd1234efgh5678"', 'password: hunter22hunter', 'aws AKIAABCDEFGHIJKLMNOP', 'token sk-ant-abcdefghijklmnopqrstuvwx', '-----BEGIN RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA', '-----END RSA PRIVATE KEY-----', 'keyboard layout: qwerty'].join('\n');
    fs.writeFileSync(path.join(project.path, 'settings.md'), body);
    const preview = (await app.json<{ text: string; redacted: number }>(`/api/projects/${project.id}/artifact?path=settings.md`)).body;
    expect(preview.redacted).toBe(5);
    for (const secret of ['abcd1234efgh5678', 'hunter22hunter', 'AKIAABCDEFGHIJKLMNOP', 'sk-ant-abcdefghijklmnopqrstuvwx', 'MIIEowIBAAKCAQEA']) expect(preview.text).not.toContain(secret);
    expect(preview.text).toContain('api_key = "');
    expect(preview.text).toContain('keyboard layout: qwerty');
    const clean = (await app.json<{ redacted: number }>(`/api/projects/${project.id}/artifact?path=settings.md`.replace('settings.md', 'settings.md'))).body;
    expect(clean.redacted).toBe(5);
  });

  it('stops reading a very large folder at its limit and says so', async () => {
    const app = makeApp({ ACC_ARTIFACT_SCAN_LIMIT: '50' }, []);
    const project = (await post<{ project: Project }>(app, '/api/projects', { name: 'Big' })).body.project;
    for (let i = 0; i < 80; i++) fs.writeFileSync(path.join(project.path, `f${i}.txt`), 'x');
    const list = (await app.json<ArtifactsResponse>(`/api/projects/${project.id}/artifacts`)).body;
    expect(list).toMatchObject({ truncated: true, scanned: 50, total: 50 });
  });
});

describe('home', () => {
  it('reports failed sessions with their reason and sessions waiting for a decision', async () => {
    const failing = scriptedProvider('failing', async () => { throw new Error('model overloaded'); });
    const asking = scriptedProvider('asking', async (ctx) => { await ctx.requestApproval('Write', 'a.txt', ctx.signal); finish(ctx); });
    const app = makeApp({}, [failing, asking]);
    const project = await register(app, repo());
    const failed = await ended(app, (await post<SessionResponse>(app, '/api/sessions', { projectId: project.id, provider: 'failing', prompt: 'x' })).body.session.id);
    const waiting = (await post<SessionResponse>(app, '/api/sessions', { projectId: project.id, provider: 'asking', prompt: 'needs a yes' })).body.session.id;
    const home = await waitFor(async () => { const h = (await app.json<HomeResponse>('/api/home')).body; return h.attention.length > 0 && h; });
    expect(home.sessions.recent.find((s) => s.id === failed.id)).toMatchObject({ status: 'failed', failure: expect.stringContaining('model overloaded') });
    expect(home.sessions.active.map((s) => s.id)).toEqual([waiting]);
    expect(home.attention).toContainEqual({ projectId: project.id, projectName: project.name, severity: 'warning', area: 'approval', text: 'A session is waiting for your decision: needs a yes' });
    expect(home.workspace.kind).toBe('personal');
    await post(app, `/api/sessions/${waiting}/cancel`);
    await ended(app, waiting);
  });
});
