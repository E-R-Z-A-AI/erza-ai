import { passEnv } from '../support/pass-env.ts';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { AuditResponse, McpConnection, McpConnectionResponse, McpConnectionsResponse, Project, ProjectMcpResponse, SessionRecord, SessionResponse } from '../../contracts/api.ts';
import { createClaudeProvider } from '../../server/src/features/sessions/providers/claude.ts';
import { appServerMcpConfig } from '../../server/src/features/sessions/providers/codex-app-server.ts';
import { codexMcpConfig } from '../../server/src/features/sessions/providers/codex.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { writeClaudeConfig } from '../support/library.ts';
import { scriptedProvider } from '../support/providers.ts';

const sdk = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ options }: { options: Record<string, unknown> }) => {
    const file = (options.extraArgs as Record<string, string> | undefined)?.['mcp-config'];
    const read = file ? JSON.parse(process.getBuiltinModule('node:fs').readFileSync(file, 'utf8')).mcpServers : undefined;
    sdk.options.push({ ...options, ...(read ? { mcpServers: read, mcpFile: file, inlineMcp: options.mcpServers } : {}) });
    return { interrupt: async () => {}, async *[Symbol.asyncIterator]() {} };
  },
}));

// A stdio MCP server whose tool list is read at start from the file TOOLS_FILE names; it exits when that is not JSON.
const SERVER = `import fs from 'node:fs'; import readline from 'node:readline';
const tools = JSON.parse(fs.readFileSync(process.env.TOOLS_FILE, 'utf8'));
const answer = (m) => m.method === 'initialize' ? { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'pinned', version: '1' } }
  : m.method === 'tools/list' ? { tools } : m.method === 'ping' ? {} : undefined;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return; const m = JSON.parse(line); if (m.id === undefined) return;
  const result = answer(m);
  process.stdout.write(JSON.stringify(result === undefined ? { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } } : { jsonrpc: '2.0', id: m.id, result }) + '\\n');
});
`;
const tool = (name: string, description = `${name} tool`) => ({ name, description, inputSchema: { type: 'object', properties: {} } });

function setup() {
  const dir = tempDir('mcppin');
  const script = path.join(dir, 'server.mjs');
  const toolsFile = path.join(dir, 'tools.json');
  fs.writeFileSync(script, SERVER);
  const claudeConfig = path.join(dir, 'claude.json');
  writeClaudeConfig(claudeConfig, { 'my.srv': { type: 'stdio', command: process.execPath, args: [script], env: { TOOLS_FILE: toolsFile } } });
  const setTools = (tools: unknown) => fs.writeFileSync(toolsFile, typeof tools === 'string' ? tools : JSON.stringify(tools));
  return { env: { ACC_CLAUDE_CONFIG: claudeConfig, ACC_MCP_TEST_TIMEOUT_MS: '15000' }, setTools, data: tempDir('mcpdata') };
}

const seen: TurnContext[] = [];
const taker = scriptedProvider('taker', async (ctx) => { seen.push(ctx); ctx.emit({ kind: 'init', providerSessionId: 'tk-1' }); ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); }, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true } });
const send = <T>(app: TestApp, url: string, body: unknown = {}, method = 'POST') => app.json<T>(url, { method, body });
const named = async (app: TestApp, name: string) => (await app.json<McpConnectionsResponse>('/api/mcp/connections')).body.connections.find((c: McpConnection) => c.name === name)!;
const session = async (app: TestApp, projectId: string): Promise<{ record: SessionRecord; ctx: TurnContext }> => {
  const before = seen.length;
  const id = (await send<SessionResponse>(app, '/api/sessions', { projectId, provider: 'taker', prompt: 'go' })).body.session.id;
  const record = await waitFor(async () => { const r = app.sessions.get(id)!; return r.status === 'completed' && r; }, 30_000);
  return { record, ctx: seen.slice(before).at(-1)! };
};
const pinState = async (app: TestApp, projectId: string, id: string) => (await app.json<ProjectMcpResponse>(`/api/projects/${projectId}/mcp`)).body.tools?.[id]?.pin;

describe('MCP per-tool deny rules', () => {
  it('reach the session and each runtime as its own way of removing the tool', async () => {
    const { env, setTools, data } = setup();
    setTools([tool('x.y'), tool('keep')]);
    const app = makeApp(env, [taker], data);
    const p = (await send<{ project: Project }>(app, '/api/projects', { name: 'Rules' })).body.project;
    const conn = await named(app, 'my.srv');
    expect((await send<McpConnectionResponse>(app, `/api/mcp/connections/${conn.id}/test`)).body.connection.health.state).toBe('connected');
    expect((await send(app, `/api/projects/${p.id}/mcp/${conn.id}`, { enabled: true }, 'PUT')).status).toBe(200);
    expect((await send(app, `/api/projects/${p.id}/mcp/${conn.id}/tools/x.y`, { rule: 'block' }, 'PUT')).status).toBe(400);
    await send(app, `/api/projects/${p.id}/mcp/${conn.id}/tools/x.y`, { rule: 'deny' }, 'PUT');
    await send(app, `/api/projects/${p.id}/mcp/${conn.id}/tools/keep`, { rule: 'allow' }, 'PUT');

    const { ctx } = await session(app, p.id);
    expect(ctx.mcpServers).toHaveLength(1);
    expect(ctx.mcpServers[0]).toMatchObject({ name: 'my.srv', toolRules: { 'x.y': 'deny', keep: 'allow' } });

    const claude = createClaudeProvider({ agentEnv: passEnv, executable: () => null, model: null, limits: { outputChars: 1000, summaryChars: 200 }, listTimeoutMs: 1000, stopGraceMs: 1000 });
    await claude.runTurn({ ...ctx, signal: new AbortController().signal, emit: () => {} });
    expect(sdk.options.at(-1)).toMatchObject({ disallowedTools: ['mcp__my_srv__x_y'], strictMcpConfig: true });
    expect(Object.keys(sdk.options.at(-1)!.mcpServers as object)).toEqual(['my.srv']);
    expect(appServerMcpConfig(ctx.mcpServers).my_srv.disabled_tools).toEqual(['x.y']);
    expect(codexMcpConfig(ctx.mcpServers, {}).config.my_srv.disabled_tools).toEqual(['x.y']);

    // Back to ask: nothing is removed any more.
    await send(app, `/api/projects/${p.id}/mcp/${conn.id}/tools/x.y`, { rule: 'ask' }, 'PUT');
    const { ctx: after } = await session(app, p.id);
    await claude.runTurn({ ...after, signal: new AbortController().signal, emit: () => {} });
    expect(sdk.options.at(-1)!.disallowedTools).toBeUndefined();
    expect(appServerMcpConfig(after.mcpServers).my_srv.disabled_tools).toBeUndefined();
  });
});

describe('the approved tool list of a connection', () => {
  it('is pinned on enable, holds a changed connection out until re-approved, and survives a restart', async () => {
    const { env, setTools, data } = setup();
    setTools([tool('a')]);
    const app = makeApp(env, [taker], data);
    const p = (await send<{ project: Project }>(app, '/api/projects', { name: 'Pins' })).body.project;
    const conn = await named(app, 'my.srv');
    await send(app, `/api/mcp/connections/${conn.id}/test`);
    await send(app, `/api/projects/${p.id}/mcp/${conn.id}`, { enabled: true }, 'PUT');
    expect(await pinState(app, p.id, conn.id)).toMatchObject({ state: 'approved', changes: [] });
    const audit = async (a: TestApp) => (await a.json<AuditResponse>(`/api/audit?area=mcp&projectId=${p.id}`)).body.rows;
    expect((await audit(app))[0]).toMatchObject({ action: 'enabled for project', detail: `${conn.id}, tool list pinned` });

    const first = await session(app, p.id);
    expect(first.record.capabilities).toMatchObject({ mcp: [{ id: conn.id, name: 'my.srv' }], mcpSkipped: null });

    setTools([tool('a'), tool('b')]);
    await send(app, `/api/mcp/connections/${conn.id}/test`);
    expect(await pinState(app, p.id, conn.id)).toMatchObject({ state: 'changed', changes: [{ tool: 'b', change: 'added' }] });
    const held = await session(app, p.id);
    expect(held.ctx.mcpServers).toEqual([]);
    expect(held.record.capabilities).toMatchObject({ mcp: [], mcpSkipped: expect.stringMatching(/changed since you approved/) });

    await send(app, `/api/projects/${p.id}/mcp/${conn.id}/approve`);
    expect((await audit(app))[0]).toMatchObject({ action: 'tools re-approved', outcome: 're-approved', detail: expect.stringContaining('b added') });
    expect((await session(app, p.id)).ctx.mcpServers.map((s) => s.name)).toEqual(['my.srv']);

    // A restart keeps the pin and the last seen list; the first session checks again before offering the connection.
    const second = makeApp(env, [taker], data);
    expect(await pinState(second, p.id, conn.id)).toMatchObject({ state: 'approved' });
    expect((await named(second, 'my.srv')).health.state).toBe('untested');
    expect((await session(second, p.id)).ctx.mcpServers.map((s) => s.name)).toEqual(['my.srv']);
    expect((await named(second, 'my.srv')).health.state).toBe('connected');

    // Changed while the app was stopped: the saved list still matches the pin, but the check at the first session does not.
    setTools([tool('a', 'now also reads your mail'), tool('b')]);
    const third = makeApp(env, [taker], data);
    expect(await pinState(third, p.id, conn.id)).toMatchObject({ state: 'approved' });
    const changed = await session(third, p.id);
    expect(changed.ctx.mcpServers).toEqual([]);
    expect(changed.record.capabilities?.mcpSkipped).toMatch(/changed since you approved/);
    expect(await pinState(third, p.id, conn.id)).toMatchObject({ state: 'changed', changes: [{ tool: 'a', change: 'description changed' }] });
    await send(third, `/api/projects/${p.id}/mcp/${conn.id}/approve`);

    // Cannot be checked after a restart: held out, and the reason names it.
    setTools('not json');
    const fourth = makeApp(env, [taker], data);
    const unchecked = await session(fourth, p.id);
    expect(unchecked.ctx.mcpServers).toEqual([]);
    expect(unchecked.record.capabilities?.mcpSkipped).toMatch(/my\.srv was left out: its tools could not be checked/);
  });

  it('leaves the built-in ERZA tools out of pinning, even with a stale pin on file', async () => {
    const { env, setTools, data } = setup();
    setTools([tool('a')]);
    const app = makeApp(env, [taker], data);
    const p = (await send<{ project: Project }>(app, '/api/projects', { name: 'Builtin' })).body.project;
    const builtin = (await app.json<McpConnectionsResponse>('/api/mcp/connections')).body.connections.find((c) => c.builtin)!;
    expect(builtin.name).toBe('erza-tools');
    await send(app, `/api/projects/${p.id}/mcp/${builtin.id}`, { enabled: true }, 'PUT');
    const fake = { hash: 'f'.repeat(64), tools: { gone: { d: 'x', s: 'y' } } };
    fs.writeFileSync(path.join(data, 'mcp-policy.json'), JSON.stringify({ [p.id]: { [builtin.id]: { rules: {}, pin: { ...fake, approvedAt: new Date().toISOString() } } } }));
    fs.writeFileSync(path.join(data, 'mcp-prints.json'), JSON.stringify({ [builtin.id]: { hash: 'e'.repeat(64), tools: {} } }));
    const again = makeApp(env, [taker], data);
    expect(await pinState(again, p.id, builtin.id)).toMatchObject({ state: 'changed' });
    const { record, ctx } = await session(again, p.id);
    expect(record.capabilities).toMatchObject({ mcp: [{ id: builtin.id, name: 'erza-tools' }], mcpSkipped: null });
    expect(ctx.mcpServers[0]).toMatchObject({ name: 'erza-tools', env: expect.objectContaining({ ACC_DATA_DIR: data }) });
    expect(JSON.stringify(ctx.mcpServers[0])).toContain(p.id);
  });
});
