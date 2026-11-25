import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { ServiceCalls } from '../../server/src/features/connections/calls.ts';
import { ServiceCatalog } from '../../server/src/features/connections/catalog.ts';
import type { CodeConnector } from '../../server/src/features/connections/sdk/connector.ts';
import { fixtureConnector, fixtureDefinition } from '../../server/src/features/connections/sdk/testing/fixture-connector.ts';
import type { ConnectionRecord, ConnectionStore } from '../../server/src/features/connections/store.ts';
import type { OAuthFlow } from '../../server/src/features/connections/oauth.ts';
import { tempDir } from '../support/fixture.ts';

const KEY = 'fixture-secret-KEY-123456';
const lan: CodeConnector = { ...fixtureConnector, definition: { ...fixtureDefinition, network: { hosts: ['{host}'], privateHosts: true } } };

const tcp = { server: null as unknown as net.Server, port: 0, closed: 0 };
beforeAll(async () => {
  tcp.server = net.createServer((s) => { s.on('close', () => { tcp.closed += 1; }); s.on('error', () => {}); });
  await new Promise<void>((r) => tcp.server.listen(0, '127.0.0.1', r));
  tcp.port = (tcp.server.address() as net.AddressInfo).port;
});
afterAll(() => { tcp.server.close(); });

function setup(connector: CodeConnector = fixtureConnector, host = 'api.example.com') {
  const dir = tempDir('sdk-runner');
  const config = loadConfig({ ACC_DATA_DIR: dir, ACC_CONNECTION_SDK_CALL_MS: '1000', ACC_CONNECTION_SDK_STREAM_ITEMS: '5' });
  const builtIn = path.join(dir, 'builtin');
  fs.mkdirSync(builtIn);
  fs.writeFileSync(path.join(builtIn, 'orphan.json'), JSON.stringify({ ...fixtureDefinition, id: 'orphan' }));
  const catalog = new ServiceCatalog(null, builtIn, [connector]);
  const rec: ConnectionRecord = { id: 'fx', service: 'fixture-code', name: 'fx', auth: 'api_key', settings: { host }, scopes: [], createdAt: '', reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: false };
  const store = { get: (id: string) => (id === 'fx' ? rec : undefined), credentials: async () => ({ key: KEY }) } as unknown as ConnectionStore;
  const rows: AuditNote[] = [];
  const logs: string[] = [];
  const calls = new ServiceCalls({ config, catalog, store, oauth: {} as OAuthFlow, audit: (r) => rows.push(r), log: (l) => logs.push(l), resolve: async () => ['93.184.216.34'], fetchFn: async () => new Response('{}') });
  return { calls, catalog, rows, logs };
}

const run = (s: ReturnType<typeof setup>, action: string, input: Record<string, unknown> = {}) => s.calls.execute('fx', 'fixture-code', action, input);

describe('code connector runner', () => {
  it('hides a secret in the output, the error and the log, in plain, URL-encoded and base64 forms', async () => {
    const s = setup();
    const out = await run(s, 'echo-secret');
    expect(out.ok).toBe(true);
    expect(out.output).toEqual({ plain: '[hidden]', url: '[hidden]', b64: '[hidden]' });
    const thrown = await run(s, 'throw-secret');
    expect(thrown.ok).toBe(false);
    expect(thrown.failure).toBe('Fixture: bad key [hidden]');
    await run(s, 'log-secret');
    expect(s.logs).toEqual(['Fixture: using [hidden]']);
    expect(JSON.stringify(s.rows)).not.toContain(KEY);
    expect(s.rows.filter((r) => r.action === 'connector.secret-use')).toHaveLength(3);
  });

  it('a call past the deadline fails and closes its sockets; a stream past the cap is cut', async () => {
    const s = setup(lan, '127.0.0.1');
    const before = tcp.closed;
    const hung = await run(s, 'hang', { text: String(tcp.port) });
    expect(hung.failure).toMatch(/did not finish within 1000 ms/);
    await new Promise((r) => setTimeout(r, 100));
    expect(tcp.closed).toBe(before + 1);
    const streamed = await run(s, 'stream');
    expect(streamed.output).toEqual({ items: [0, 1, 2, 3, 4], truncated: true });
  });

  it('a secret the auth kind does not list throws, and a non-JSON answer fails', async () => {
    const s = setup();
    expect((await run(s, 'refresh')).failure).toMatch(/no "refresh" secret/);
    expect((await run(s, 'not-json')).failure).toMatch(/not plain data/);
  });

  it('plain text to a public host is refused with a host-refused row, and an undeclared fetch host too', async () => {
    const s = setup();
    expect((await run(s, 'connect-off')).failure).toMatch(/encrypted/);
    expect((await run(s, 'fetch', { text: 'https://evil.example.com/x' })).failure).toMatch(/not declared/);
    const refused = s.rows.filter((r) => r.action === 'connector.host-refused');
    expect(refused.map((r) => r.detail)).toEqual([expect.stringContaining('api.example.com: a public address'), expect.stringContaining('evil.example.com: not declared')]);
  });

  it('a code service with no registered connector is not loaded', () => {
    const s = setup();
    expect(s.catalog.get('orphan')).toBeUndefined();
    expect(s.catalog.get('fixture-code')?.transport).toBe('code');
  });

  it('describe lists every host for the policy check', () => {
    const s = setup();
    expect(s.calls.describe('fx', 'fixture-code', 'echo-secret', {})).toMatchObject({ host: 'api.example.com', hosts: ['api.example.com'] });
  });
});
