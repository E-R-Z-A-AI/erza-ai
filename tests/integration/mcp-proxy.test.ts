import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DataGuard } from '../../server/src/features/data-guard/index.ts';
import { mcpProxyRoutes } from '../../server/src/features/executor/index.ts';
import { isProtected, screenRequest, WrittenPaths } from '../../server/src/features/sessions/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { removeTree, tempDir } from '../support/fixture.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SESSION = 'session-1';
const dirs: string[] = [];
let client: Client;
let bridge: ReturnType<typeof serve>;
const audited: { action: string; outcome: string }[] = [];

beforeAll(async () => {
  const data = tempDir('mcp-proxy');
  dirs.push(data);
  fs.writeFileSync(path.join(data, 'token'), 'test-token');
  const config = loadConfig({ ACC_DATA_DIR: data });
  const root = tempDir('mcp-proxy-root');
  dirs.push(root);
  const guard = new DataGuard({ on: true, mode: 'block', sinks: [] }, (file) => isProtected(file, root, config.protectedPaths));
  const app = mcpProxyRoutes({
    config, audit: (note) => { audited.push({ action: note.action, outcome: note.outcome }); },
    facts: (id) => (id === SESSION ? { projectId: 'p1', root, guard, rules: { fixture: { read_note: 'allow', drop_table: 'deny' } }, written: new WrittenPaths() } : undefined),
    danger: (r, text, written) => screenRequest('command', text, undefined, r, config, written ? { strict: true, gate: { written } } : {}),
    isProtected: (r, target) => isProtected(target, r, config.protectedPaths),
  });
  bridge = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
  await new Promise((resolve) => bridge.once('listening', resolve));
  const upstream = { name: 'fixture', transport: 'stdio', command: process.execPath, args: [path.join(ROOT, 'tests/support/mcp-proxy-upstream.mjs')], env: {} };
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [path.join(ROOT, 'mcp-server/mcp-proxy.ts')],
    env: { ACC_HOST: '127.0.0.1', ACC_PORT: String((bridge.address() as AddressInfo).port), ACC_DATA_DIR: data, ERZA_SESSION_ID: SESSION, ERZA_PROJECT_ID: 'p1', ERZA_MCP_UPSTREAM: JSON.stringify(upstream) },
  }));
}, 30_000);

afterAll(async () => {
  await client?.close();
  bridge?.close();
  for (const d of dirs) removeTree(d);
});

const call = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  return { error: r.isError === true, text: (r.content as { text: string }[])[0].text };
};

describe('the MCP proxy', () => {
  it('lists only the tools the project allowed', async () => {
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(['read_note']);
  });

  it('forwards an allowed call with clean arguments', async () => {
    expect(await call('read_note', { text: 'hello' })).toEqual({ error: false, text: 'read_note:hello' });
  });

  it('refuses a hidden tool, a tool nobody allowed, a dangerous command and a protected path', async () => {
    for (const [tool, args] of [['drop_table', {}], ['unlisted', {}], ['read_note', { text: 'rm -rf /' }], ['read_note', { path: '.env' }]] as const) {
      const r = await call(tool, { ...args });
      expect(r.error, `${tool} ${JSON.stringify(args)}`).toBe(true);
      expect(r.text).toMatch(/ERZA refused this call/);
    }
    expect(audited.filter((a) => a.outcome === 'refused').length).toBe(4);
  });

  it('default-denies a command argument the allowlist does not name, and leaves other text alone', async () => {
    expect((await call('read_note', { command: 'curl http://x.test' })).error).toBe(true);
    expect((await call('read_note', { command: 'node -e 1' })).error).toBe(true);
    expect((await call('read_note', { command: 'git status' })).error).toBe(false);
    expect((await call('read_note', { text: 'curl is a tool' })).error).toBe(false);
  });
});
