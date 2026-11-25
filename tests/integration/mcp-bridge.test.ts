import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project, SessionResponse } from '../../contracts/api.ts';
import { ERZA_TOOL_ROUTES } from '../../server/src/features/agent-tools/index.ts';
import { McpBridge } from '../../server/src/features/mcp/bridge.ts';
import { McpConnections } from '../../server/src/features/mcp/connections.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { sessionMayCall } from '../../server/src/shared/session-tokens.ts';
import { TOKEN_HEADER } from '../../server/src/shared/security.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv, makeApp, waitFor } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { tempDir } from '../support/fixture.ts';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => { while (closers.length) await closers.pop()!(); });

async function listen(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }));
  return (server.address() as AddressInfo).port;
}

const seen: { auth: (string | undefined)[]; key: (string | undefined)[] } = { auth: [], key: [] };
async function upstream(valid: () => string): Promise<number> {
  return listen(async (req, res) => {
    seen.auth.push(req.headers.authorization);
    seen.key.push(req.headers['x-api-key'] as string | undefined);
    if (req.headers.authorization !== `Bearer ${valid()}`) { res.writeHead(401).end('unauthorized'); return; }
    const server = new McpServer({ name: 'notes', version: '1' });
    server.registerTool('ping', { description: 'answers pong' }, async () => ({ content: [{ type: 'text', text: 'pong' }] }));
    server.registerTool('secret_op', { description: 'a tool the project denies' }, async () => ({ content: [{ type: 'text', text: 'done' }] }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => { void transport.handleRequest(req, res, raw ? JSON.parse(raw) : undefined); });
  });
}

describe('a remote connection reached through the bridge', () => {
  it('adds the sign-in and stored headers itself, renews on a refusal, and hides tools set to deny', async () => {
    seen.auth.length = 0; seen.key.length = 0;
    const live = { token: 'first' };
    const port = await upstream(() => live.token);
    const dir = tempDir('bridge');
    const config = loadConfig({ ...isolatedEnv(dir), ACC_MCP_SECRETS_NO_VAULT: 'plain' });
    const auth = { signedIn: () => true, headers: async () => ({ Authorization: `Bearer ${live.token}` }) };
    const connections = new McpConnections(config, new Store(dir), () => [{ id: 'p1', path: dir, enabledMcp: [] }], () => null, null, auth, null, fetch);
    const added = await connections.add({ name: 'notes', url: `http://127.0.0.1:${port}/mcp`, headers: { 'X-Api-Key': 'stored-key' } });
    const project = { id: 'p1', path: dir, enabledMcp: [added.id] };
    (connections as unknown as { projects: () => unknown }).projects = () => [project];
    await connections.trust(added.id);
    connections.policy.setRule('p1', added.id, 'secret_op', 'deny');
    const bridge = new McpBridge(config, connections, fetch);
    const scope = { sessionId: 's1', projectId: 'p1', mcp: [added.id] };
    const ask = (method: string, params?: unknown, id = 1) => bridge.handle(scope, added.id, { jsonrpc: '2.0', id, method, params: params as Record<string, unknown> }) as Promise<{ result: Record<string, unknown> }>;

    expect(((await ask('initialize', { protocolVersion: '2025-03-26' })).result.serverInfo as { name: string }).name).toBe('notes');
    expect(((await ask('tools/list')).result.tools as { name: string }[]).map((t) => t.name)).toEqual(['ping']);
    expect(await ask('tools/call', { name: 'ping', arguments: {} })).toMatchObject({ result: { content: [{ text: 'pong' }] } });
    expect(await ask('tools/call', { name: 'secret_op', arguments: {} })).toMatchObject({ result: { isError: true } });
    expect(seen.key.every((k) => k === 'stored-key')).toBe(true);

    live.token = 'second';
    expect(await ask('tools/call', { name: 'ping', arguments: {} })).toMatchObject({ result: { content: [{ text: 'pong' }] } });
    expect(seen.auth.at(-1)).toBe('Bearer second');
    expect(await bridge.handle(scope, added.id, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
  }, 60_000);

  it('is refused for a connection the project did not enable', async () => {
    const dir = tempDir('bridge-off');
    const config = loadConfig(isolatedEnv(dir));
    const connections = new McpConnections(config, new Store(dir), () => [{ id: 'p1', path: dir, enabledMcp: [] }], () => null, null, null, null, fetch);
    const added = await connections.add({ name: 'notes', url: 'https://mcp.example.test/mcp' });
    await expect(new McpBridge(config, connections, fetch).handle({ sessionId: 's1', projectId: 'p1', mcp: [added.id] }, added.id, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).rejects.toThrow(/not available to this session/);
  });

  it('is reached only with a session token that names the connection', async () => {
    const t = makeApp();
    const post = (token: string) => t.request('/api/mcp-bridge/c1', { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'ping' }, token });
    expect((await post(t.sessions.tokens.issue({ sessionId: 's1', projectId: 'p1', mcp: [] }))).status).toBe(403);
    expect((await post(t.sessions.tokens.issue({ sessionId: 's1', projectId: 'p1', mcp: ['other'] }))).status).toBe(403);
    expect((await post(t.sessions.tokens.issue({ sessionId: 's1', projectId: 'p1', mcp: ['c1'] }))).status).toBe(404);
    expect((await t.request('/api/mcp-bridge/c1', { method: 'POST', body: {} })).status).toBe(403);
    expect((await post(t.token)).status).toBe(403);
    expect(await sessionMayCall({ sessionId: 's1', projectId: 'p1' }, 'POST', '/api/mcp-bridge/c1', async () => '')).toBe(false);
  });

  it('hands an attended session the bridge address with its own session token, which the bridge takes', async () => {
    const port = await upstream(() => 'stored');
    let answered = 0;
    let given: Record<string, string> = {};
    const taker = scriptedProvider('taker', async (ctx) => {
      const bridged = ctx.mcpServers.find((s) => s.transport !== 'stdio' && s.viaBridge);
      if (bridged && bridged.transport !== 'stdio') {
        given = bridged.headers;
        answered = (await t.request(new URL(bridged.url).pathname, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers: bridged.headers })).status;
      }
      ctx.emit({ kind: 'init', providerSessionId: 'tk-1' });
      ctx.emit({ kind: 'result', ok: true, subtype: 'success' });
    }, { capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true } });
    const t = makeApp({ ACC_MCP_SECRETS_NO_VAULT: 'plain' }, [taker]);
    const p = (await t.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Remote' } })).body.project;
    const added = (await t.json<{ connection: { id: string } }>('/api/mcp/connections', { method: 'POST', body: { name: 'notes', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: 'Bearer stored' } } })).body.connection;
    expect((await t.json<{ connection: { health: { state: string } } }>(`/api/mcp/connections/${added.id}/test`, { method: 'POST' })).body.connection.health.state).toBe('connected');
    expect((await t.json(`/api/projects/${p.id}/mcp/${added.id}`, { method: 'PUT', body: { enabled: true } })).status).toBe(200);
    const id = (await t.json<SessionResponse>('/api/sessions', { method: 'POST', body: { projectId: p.id, provider: 'taker', prompt: 'go' } })).body.session.id;
    await waitFor(async () => t.sessions.get(id)?.status === 'completed', 30_000);
    expect(given[TOKEN_HEADER]).toBeTruthy();
    expect(given[TOKEN_HEADER]).not.toBe(t.token);
    expect(JSON.stringify(given)).not.toContain('stored');
    expect(answered).toBe(200);
  }, 60_000);

  it('no longer has a token route, and nothing under mcp-server reads the token file except bridge-token', () => {
    const dir = path.resolve(import.meta.dirname, '../../mcp-server');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'bridge-token.ts')) expect(fs.readFileSync(path.join(dir, file), 'utf8'), file).not.toMatch(/'token'\)|"token"\)/);
    expect(fs.existsSync(path.join(dir, 'mcp-auth-relay.ts'))).toBe(false);
    const t = makeApp();
    expect(t.hono.routes.some((r) => r.path === '/api/mcp/connections/:id/token')).toBe(false);
  });
});

describe('ERZA tools a project set to deny', () => {
  it('are refused to that project session token and still work for another', async () => {
    const t = makeApp();
    const a = (await t.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Alpha' } })).body.project;
    const b = (await t.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Beta' } })).body.project;
    const builtin = (await t.services.connections.list()).connections.find((c) => c.builtin)!;
    t.services.connections.policy.setRule(a.id, builtin.id, 'knowledge_search', 'deny');
    const tokenA = t.sessions.tokens.issue({ sessionId: 'sa', projectId: a.id });
    const tokenB = t.sessions.tokens.issue({ sessionId: 'sb', projectId: b.id });
    const search = (id: string, token: string) => t.request(`/api/projects/${id}/tools/knowledge-search`, { method: 'POST', body: { query: 'x' }, token });
    const refused = await search(a.id, tokenA);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as { error: string }).error).toMatch(/set to deny/);
    expect((await search(b.id, tokenB)).status).not.toBe(403);
    const other = await t.request(`/api/projects/${a.id}/tools/session-search`, { method: 'POST', body: { query: 'x' }, token: tokenA });
    expect(other.status).not.toBe(403);
  });

  it('are all named by the one map the bridge reads', () => {
    const dir = path.resolve(import.meta.dirname, '../../mcp-server');
    const names = ['erza-tools.ts', 'personal-tools.ts'].flatMap((f) => [...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/(?:registerTool|graphTool)\('([a-z_]+)'/g)].map((m) => m[1]!));
    const routes = ['erza-tools.ts', 'personal-tools.ts'].flatMap((f) => [...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/bridge(?:<[^>]*>)?\('([a-z/-]+)'/g)].map((m) => m[1]!));
    expect(names.length).toBeGreaterThan(20);
    for (const name of names) expect(ERZA_TOOL_ROUTES, name).toHaveProperty(name);
    for (const route of routes) expect(Object.values(ERZA_TOOL_ROUTES), route).toContain(route);
  });
});
