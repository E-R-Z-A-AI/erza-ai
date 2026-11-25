import { describe, expect, it } from 'vitest';
import { DataGuard } from '../../server/src/features/data-guard/index.ts';
import { checkMcpCall, type McpCheckDeps } from '../../server/src/features/executor/mcp-proxy-check.ts';
import { proxySpecs } from '../../server/src/features/executor/index.ts';
import type { McpSpec } from '../../server/src/features/mcp/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const config = loadConfig({ ACC_DATA_DIR: 'data', ACC_MCP_PROXY_ARG_LIMIT: '5' });

const deps = (over: Partial<McpCheckDeps> = {}, guard = new DataGuard({ on: true, mode: 'block', sinks: [] }, () => false)): McpCheckDeps => ({
  config, rules: { read: 'allow', write: 'allow', gone: 'deny' }, guard,
  danger: (t, _command) => (/rm -rf/.test(t) ? { reason: 'deletes recursively', refuse: true } : null),
  isProtected: (t) => /\.env$/.test(t),
  ...over,
});
const check = (tool: string, args: unknown, d = deps(), server = 'srv') => checkMcpCall({ server, tool, arguments: args }, d);

describe('checking an MCP call for an unattended session', () => {
  it('allows only a tool the project allowed', () => {
    expect(check('read', { q: 'hello' }).allow).toBe(true);
    expect(check('gone', {})).toMatchObject({ allow: false, reason: expect.stringContaining('Denied') });
    expect(check('unknown', {})).toMatchObject({ allow: false, reason: expect.stringContaining('nobody to ask') });
  });

  it('refuses a dangerous command in any string, nested or in a list', () => {
    expect(check('read', { a: { b: ['x', 'rm -rf /'] } })).toMatchObject({ allow: false, reason: expect.stringContaining('never runs') });
  });

  it('tells the danger check which values are command text', () => {
    const seen: [string, boolean][] = [];
    check('read', { command: 'ls', query: 'hello', nested: { script: 'x' } }, deps({ danger: (t, command) => { seen.push([t, command]); return null; } }));
    expect(seen).toEqual([['ls', true], ['hello', false], ['x', true]]);
  });

  it('refuses a protected path but not a URL that ends alike', () => {
    expect(check('write', { path: 'config/.env' }).allow).toBe(false);
    expect(check('write', { url: 'https://example.com/x/.env' }).allow).toBe(true);
  });

  it('refuses a call with more values than the limit, and one nested too deep', () => {
    expect(check('read', { l: ['a', 'b', 'c', 'd', 'e', 'f'] }).allow).toBe(false);
    let deep: unknown = 'x';
    for (let i = 0; i < 12; i++) deep = { d: deep };
    expect(check('read', deep).allow).toBe(false);
  });

  it('refuses a call that fits no longer string a command key could hide in', () => {
    const long = 'x'.repeat(config.dangerCheckMaxChars + 1);
    expect(check('read', { command: long }).allow).toBe(false);
    expect(check('read', { body: long }).allow).toBe(true);
  });

  it('treats a remote server as a sink once the session has seen a secret', () => {
    const guard = new DataGuard({ on: true, mode: 'block', sinks: [] }, () => false);
    guard.localServers = new Set();
    guard.see({ kind: 'tool', phase: 'call', toolId: '1', name: 'Read' });
    guard.see({ kind: 'tool', phase: 'result', toolId: '1', output: 'AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\n-----BEGIN PRIVATE KEY-----' });
    expect(check('read', { q: 'hi' }, deps({}, guard), 'remote').allow).toBe(false);
    guard.localServers = new Set(['remote']);
    expect(check('read', { q: 'hi' }, deps({}, guard), 'remote').allow).toBe(true);
  });
});

describe('fronting a session\'s MCP servers with the proxy', () => {
  const session = { id: 's1', projectId: 'p1' };
  const own = { name: 'erza-tools', transport: 'stdio', command: config.nodePath, args: [config.erzaToolsServer], env: {} } as const satisfies McpSpec;
  const local = { name: 'files', transport: 'stdio', command: 'node', args: ['srv.js'], env: { TOKEN: 'secret-value' }, toolRules: { read: 'allow' } } as const satisfies McpSpec;
  const remote = { name: 'web', transport: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer secret-value' } } as const satisfies McpSpec;

  it('replaces each project server, keeps the name and rules, and carries secrets only in the environment', () => {
    const [builtin, files, web] = proxySpecs(config, [own, local, remote], session);
    expect(builtin).toEqual(own);
    for (const s of [files, web]) {
      expect(s).toMatchObject({ transport: 'stdio', command: config.nodePath, args: [config.mcpProxyServer] });
      expect(JSON.stringify([s.transport === 'stdio' ? s.args : [], s.name])).not.toContain('secret-value');
    }
    expect(files).toMatchObject({ name: 'files', toolRules: { read: 'allow' }, upstream: 'local' });
    expect(web).toMatchObject({ name: 'web', upstream: 'remote' });
    expect(files.transport === 'stdio' && JSON.parse(files.env.ERZA_MCP_UPSTREAM)).toMatchObject({ command: 'node', env: { TOKEN: 'secret-value' } });
    expect(files.transport === 'stdio' && files.env).toMatchObject({ ERZA_SESSION_ID: 's1', ERZA_PROJECT_ID: 'p1' });
  });

  it('leaves the executor server alone, so the native tools it hides stay hidden', () => {
    const executor = { name: 'erza-executor', transport: 'stdio' as const, command: config.nodePath, args: [config.executorToolsServer], env: {}, hides: ['Bash', 'Write'] };
    expect(proxySpecs(config, [executor], session)[0]).toEqual(executor);
  });
});
