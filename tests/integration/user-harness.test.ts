import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, describe, expect, it } from 'vitest';
import type { UserHarnessStatus } from '../../contracts/api.ts';
import { createApp, createServices } from '../../server/src/app.ts';
import { runCli, UserHarness, type RunCli } from '../../server/src/features/user-harness/index.ts';
import { createProviders } from '../../server/src/features/sessions/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { USER_LEVEL_ENV } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) removeTree(d); });

// Stands in for `claude mcp add|remove --scope user`: records the call and edits only the temp claude.json.
// A local-scope call is kept under the folder it ran in, as Claude Code keys it.
function fakeCli(configFile: string, calls: string[][], failWith?: string): RunCli {
  return async (_command, args, cwd) => {
    calls.push(cwd ? [...args, `@${path.basename(cwd)}`] : args);
    if (failWith) return { found: true, code: 1, out: failWith };
    const file = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
    file.mcpServers ??= {};
    const local = args[args.indexOf('--scope') + 1] === 'local';
    if (local && !cwd) return { found: true, code: 1, out: 'local scope needs a folder' };
    file.projects ??= {};
    const servers = local ? ((file.projects[cwd!.replaceAll('\\', '/')] ??= {}).mcpServers ??= {}) : file.mcpServers;
    if (args[1] === 'add') {
      const dash = args.indexOf('--');
      const env: Record<string, string> = {};
      args.slice(0, dash).forEach((a, i) => { if (a === '-e') { const [k, ...v] = args[i + 1].split('='); env[k] = v.join('='); } });
      servers[args[2]] = { type: 'stdio', command: args[dash + 1], args: args.slice(dash + 2), env };
    } else delete servers[args[2]];
    fs.writeFileSync(configFile, JSON.stringify(file));
    return { found: true, code: 0, out: '' };
  };
}

function setup(failWith?: string, cliPresent = true) {
  const home = tempDir('uh'); dirs.push(home);
  const claudeJson = path.join(home, 'claude.json');
  const claudeMd = path.join(home, 'dot-claude', 'CLAUDE.md');
  const env = { ...isolatedEnv(path.join(home, 'data')), ACC_CLAUDE_CONFIG: claudeJson, ACC_USER_CLAUDE_MD: claudeMd, ACC_CLAUDE_PATH: path.join(home, cliPresent ? 'fake-claude' : 'nothing-here') };
  fs.writeFileSync(path.join(home, 'fake-claude'), '');
  const config = loadConfig(env);
  const store = new Store(config.dataDir);
  const token = store.issueToken();
  const calls: string[][] = [];
  const services = createServices(config, store, createProviders(config), env);
  services.userHarness = new UserHarness(config, fakeCli(claudeJson, calls, failWith), () => {}, () => services.registry.list());
  const app = createApp({ ...services, token, toolchain: async () => ({ tools: [], providers: {}, checkedAt: 'now' }) });
  const host = '127.0.0.1:4599';
  const paired = Promise.resolve(app.request(`/pair?code=${services.auth.issueCode().code}`, { headers: { host } })).then((r) => r.headers.get('set-cookie')!.split(';')[0]!);
  // The switch is the page's; the user-level tools are what the token-file bridge calls.
  const call = async <T = Record<string, unknown>>(url: string, method = 'GET', body?: unknown) => {
    const auth: Record<string, string> = url.startsWith('/api/user-tools/') ? { 'x-acc-token': token } : { cookie: await paired, 'sec-fetch-site': 'same-origin' };
    const r = await app.request(url, { method, headers: { host, ...auth, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json()) as T };
  };
  return { config, calls, call, claudeJson, claudeMd, services };
}

describe('the user-level harness switch', () => {
  it('sets the tools per project: on in non-code folders, off in software ones, with no user-level server or block', async () => {
    const t = setup();
    const notes = tempDir('uh-notes'); const repo = tempDir('uh-repo'); dirs.push(notes, repo);
    fs.mkdirSync(path.join(repo, '.git'));
    const add = async (dir: string) => (await t.call<{ project: { id: string; kind: string } }>('/api/projects', 'POST', { path: dir })).body.project;
    expect((await add(notes)).kind).toBe('general');
    expect((await add(repo)).kind).toBe('software');
    expect((await t.call<UserHarnessStatus>('/api/user-harness/enable', 'POST')).body.mode).toBe('user');
    const per = await t.call<UserHarnessStatus>('/api/user-harness/per-project', 'POST');
    expect(per.status).toBe(200);
    expect(per.body).toMatchObject({ mode: 'projects', server: 'absent', block: 'absent', note: null });
    expect(per.body.projects.filter((p) => p.on).map((p) => p.kind)).toEqual(['general']);
    expect(t.calls.at(-2)).toEqual(expect.arrayContaining(['add', '--scope', 'local', `@${path.basename(notes)}`]));
    expect(t.calls.at(-1)).toEqual(expect.arrayContaining(['remove', '--scope', 'user']));
    expect(JSON.parse(fs.readFileSync(t.claudeJson, 'utf8')).mcpServers[t.config.userMcpName]).toBeUndefined();
    const again = t.calls.length;
    await t.call('/api/user-harness/per-project', 'POST');
    expect(t.calls.length).toBe(again);
    const off = await t.call<UserHarnessStatus>('/api/user-harness/disable', 'POST');
    expect(off.body).toMatchObject({ mode: 'off', state: 'off' });
    expect(off.body.projects.some((p) => p.on)).toBe(false);
  });

  it('turns on and off, adding and removing only its own server and block', async () => {
    const t = setup();
    fs.mkdirSync(path.dirname(t.claudeMd), { recursive: true });
    fs.writeFileSync(t.claudeMd, '# Mine\r\nkeep me\r\n');
    fs.writeFileSync(t.claudeJson, JSON.stringify({ mcpServers: { other: { command: 'x' } } }));
    expect((await t.call<UserHarnessStatus>('/api/user-harness')).body).toMatchObject({ state: 'off', server: 'absent', block: 'absent', cli: { found: true } });

    const on = await t.call<UserHarnessStatus>('/api/user-harness/enable', 'POST');
    expect(on.body.state).toBe('on');
    expect(t.calls[0].slice(0, 5)).toEqual(['mcp', 'add', 'erza', '--scope', 'user']);
    expect(t.calls[0]).toContain('ERZA_USER_LEVEL=1');
    const added = JSON.parse(fs.readFileSync(t.claudeJson, 'utf8')).mcpServers;
    expect(Object.keys(added)).toEqual(['other', 'erza']);
    expect(added.erza.args[0]).toMatch(/user-tools\.ts$/);
    expect(fs.readFileSync(t.claudeMd, 'utf8').startsWith('# Mine\r\nkeep me\r\n')).toBe(true);

    const again = await t.call<UserHarnessStatus>('/api/user-harness/enable', 'POST');
    expect(again.body.state).toBe('on');
    expect(fs.readFileSync(t.claudeMd, 'utf8').match(/erza:start/g)).toHaveLength(1);

    const off = await t.call<UserHarnessStatus>('/api/user-harness/disable', 'POST');
    expect(off.body.state).toBe('off');
    expect(fs.readFileSync(t.claudeMd, 'utf8')).toBe('# Mine\r\nkeep me\r\n');
    expect(Object.keys(JSON.parse(fs.readFileSync(t.claudeJson, 'utf8')).mcpServers)).toEqual(['other']);
  });

  it('creates the instructions file when it is absent', async () => {
    const t = setup();
    expect((await t.call<UserHarnessStatus>('/api/user-harness/enable', 'POST')).body.state).toBe('on');
    expect(fs.readFileSync(t.claudeMd, 'utf8')).toContain('<!-- erza:end -->');
  });

  it('reports drift when the block was edited or the server removed, and repairs it on enable', async () => {
    const t = setup();
    await t.call('/api/user-harness/enable', 'POST');
    fs.writeFileSync(t.claudeMd, fs.readFileSync(t.claudeMd, 'utf8').replace('list_projects', 'something_else'));
    expect((await t.call<UserHarnessStatus>('/api/user-harness')).body).toMatchObject({ state: 'drifted', block: 'changed', server: 'present' });
    expect((await t.call<UserHarnessStatus>('/api/user-harness/enable', 'POST')).body.state).toBe('on');
    fs.writeFileSync(t.claudeJson, JSON.stringify({ mcpServers: {} }));
    expect((await t.call<UserHarnessStatus>('/api/user-harness')).body).toMatchObject({ state: 'drifted', server: 'absent', block: 'present' });
  });

  it('says so when the CLI is missing, and never hand-edits the Claude Code configuration', async () => {
    const t = setup(undefined, false);
    const r = await t.call<{ error: string }>('/api/user-harness/enable', 'POST');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/CLI was not found/);
    expect(t.calls).toEqual([]);
    expect(fs.existsSync(t.claudeJson)).toBe(false);
    expect(fs.existsSync(t.claudeMd)).toBe(false);
  });

  it('writes nothing when the CLI fails, and refuses unbalanced markers before touching the CLI', async () => {
    const failing = setup('boom: no permission');
    const r = await failing.call<{ error: string }>('/api/user-harness/enable', 'POST');
    expect(r.status).toBe(502);
    expect(r.body.error).toMatch(/boom/);
    expect(fs.existsSync(failing.claudeMd)).toBe(false);

    const t = setup();
    fs.mkdirSync(path.dirname(t.claudeMd), { recursive: true });
    fs.writeFileSync(t.claudeMd, '<!-- erza:start -->\nhalf\n');
    expect((await t.call<UserHarnessStatus>('/api/user-harness')).body.block).toBe('unbalanced');
    expect((await t.call('/api/user-harness/enable', 'POST')).status).toBe(409);
    expect((await t.call('/api/user-harness/disable', 'POST')).status).toBe(409);
    expect(t.calls).toEqual([]);
    expect(fs.readFileSync(t.claudeMd, 'utf8')).toBe('<!-- erza:start -->\nhalf\n');
  });

  it('leaves a server of the same name that it did not add alone', async () => {
    const t = setup();
    fs.writeFileSync(t.claudeJson, JSON.stringify({ mcpServers: { erza: { command: 'mine', args: [] } } }));
    expect((await t.call('/api/user-harness/enable', 'POST')).status).toBe(409);
    expect((await t.call<UserHarnessStatus>('/api/user-harness/disable', 'POST')).body.state).toBe('off');
    expect(t.calls).toEqual([]);
  });

  it('serves the read-only personal tools without a project id, and no writing tool', async () => {
    const t = setup();
    t.services.registry.personal();
    const list = await t.call('/api/user-tools/projects', 'POST', {});
    expect(list.status).toBe(200);
    expect(list.body).toHaveProperty('projects');
    expect((await t.call('/api/user-tools/handoff', 'POST', { project: 'x', title: 't', request: 'r' })).status).toBe(403);
    for (const tool of ['conversations', 'everything']) expect((await t.call(`/api/user-tools/${tool}`, 'POST', { query: 'x' })).status, tool).toBe(200);
    for (const tool of ['memory-recall', 'session-search', 'nope']) expect((await t.call(`/api/user-tools/${tool}`, 'POST', {})).status, tool).toBe(403);
    expect(t.services.handoffs.list()).toEqual([]);
  });

  it('starts real programs through the runner and tells a missing one apart', async () => {
    const run = runCli(10_000);
    expect(await run(process.execPath, ['-e', 'console.log("hi")'])).toEqual({ found: true, code: 0, out: 'hi' });
    expect((await run(process.execPath, ['-e', 'process.exit(3)'])).code).toBe(3);
    expect((await run(path.join(tempDir('nope'), 'absent'), [])).found).toBe(false);
  });

  it('offers only read-only tools to a session outside ERZA, and says in one sentence that ERZA is not running', async () => {
    const t = setup();
    const client = new Client({ name: 'test', version: '1.0.0' });
    const env = { ACC_HOST: '127.0.0.1', ACC_PORT: '9', ACC_DATA_DIR: t.config.dataDir, PATH: process.env.PATH ?? '', [USER_LEVEL_ENV]: '1' };
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(path.dirname(t.config.erzaToolsServer), 'user-tools.ts')], env, stderr: 'ignore' }));
    try {
      const names = (await client.listTools()).tools.map((x) => x.name);
      expect(names).toEqual(expect.arrayContaining(['list_projects', 'project_knowledge_search']));
      expect(names).not.toContain('hand_to_project');
      const r = await client.callTool({ name: 'list_projects', arguments: {} }) as { content: { text: string }[]; isError?: boolean };
      expect(r.isError).toBe(true);
      expect(r.content[0].text).toBe('ERZA is not running; start it with npm start.');
    } finally { await client.close(); }
  });
});
