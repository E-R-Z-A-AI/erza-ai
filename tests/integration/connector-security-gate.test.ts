// Threat note (spec 28, AC-22).
// - A code connector reaches only the hosts and ports its definition declares, through the host guard (one pinned lookup,
//   metadata and link-local always refused, private addresses only for a host the person typed into a service that allows it),
//   with only the secrets its auth kind lists.
// - It cannot reach the file system, the process, other features, other connections' secrets or an inbound port; the static
//   test refuses those imports and globals. That test is a lint, not a sandbox, so it holds only for connectors written and
//   reviewed in this repository; a connector from outside it needs a real sandbox before ERZA runs it.
// - A new JSON service reaches its base URL, its OAuth addresses and its network hosts, through the egress guard.
// - Residual risk: a self-hosted service on a private address (privateHosts) can reach the person's network; it is opt-in per
//   service, limited to hosts typed into the connection, and listed in the service's hosts.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as connections from '../../server/src/features/connections/index.ts';
import { ConnectionProblem } from '../../server/src/features/connections/calls.ts';
import { harness } from '../support/connectors.ts';

const SERVER = path.join(import.meta.dirname, '../../server/src');
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));
const LEAKS = (secret: string) => [secret, '@', 'Bearer ', 'body', '"value"'];

describe('connector security gate', () => {
  it('no feature imports the SDK internals; the connections index is the surface', () => {
    const own = path.join(SERVER, 'features', 'connections');
    const importers = walk(SERVER).filter((f) => !f.startsWith(own) && /from '[^']*connections\/sdk\//.test(fs.readFileSync(f, 'utf8')));
    expect(importers).toEqual([]);
    expect(typeof connections.riskOf).toBe('function');
    expect(typeof connections.hostsOf).toBe('function');
    expect(typeof connections.scopesOf).toBe('function');
  });

  it('a flood on one connection is refused with one audit row that holds ids and the bucket only', async () => {
    const KEY = 'pd-secret-0123456789';
    const h = harness('pipedrive', { settings: { company: 'acme' }, creds: { key: KEY }, env: { ACC_CONNECTION_LIMITER_WAIT_MS: '100' }, fetchFn: async () => Response.json({ success: true, data: { id: 1 } }) });
    const results = await Promise.allSettled(Array.from({ length: 125 }, () => h.calls.execute('c1', 'pipedrive', 'add-note', { content: 'hello there', deal_id: 1 })));
    expect(results.filter((r) => r.status === 'rejected').length).toBeGreaterThan(0);
    const rows = h.rows.filter((r) => r.action === 'connector.limit-refused');
    expect(rows.length).toBe(results.filter((r) => r.status === 'rejected').length);
    for (const r of rows) {
      expect(r.detail).toMatch(/^c1 pipedrive bucket default: (wait|queue)$/);
      for (const bad of [...LEAKS(KEY), 'hello there']) expect(r.detail).not.toContain(bad);
    }
  });

  it('a refused host and a secret use each write one row without content', async () => {
    const PASS = 'redis-secret-0123456789';
    const h = harness('redis', { settings: { host: 'redis.example.com', port: '6379', tls: 'off' }, creds: { username: 'default', password: PASS }, resolve: async () => ['93.184.216.34'] });
    const out = await h.calls.execute('c1', 'redis', 'set-value', { key: 'k', value: 'private text' });
    expect(out.failure).toMatch(/must be encrypted/);
    expect(h.rows.map((r) => r.action)).toEqual(['connector.secret-use', 'connector.host-refused']);
    expect(h.rows[0]!.detail).toBe('c1 redis set-value');
    expect(h.rows[1]!.detail).toContain('redis.example.com');
    for (const r of h.rows) for (const bad of [...LEAKS(PASS), 'private text']) expect(r.detail).not.toContain(bad);
  });

  it('a missing vault secret stops the call before any network use', async () => {
    let fetched = 0;
    const json = harness('pipedrive', { settings: { company: 'acme' }, creds: {}, fetchFn: async () => { fetched += 1; return Response.json({}); } });
    await expect(json.calls.execute('c1', 'pipedrive', 'add-note', { content: 'x', deal_id: 1 })).rejects.toBeInstanceOf(ConnectionProblem);
    const code = harness('redis', { settings: { host: 'redis.example.com', port: '6379', tls: 'implicit' }, creds: {}, resolve: async () => { fetched += 1; return ['93.184.216.34']; } });
    expect((await code.calls.execute('c1', 'redis', 'get-value', { key: 'k' })).failure).toMatch(/not in the vault/);
    expect(fetched).toBe(0);
    expect(code.rows.some((r) => r.action === 'connector.host-refused')).toBe(false);
  });

  it('a resolver that fails or hangs is a refusal, never a pass', async () => {
    const broken = harness('redis', { settings: { host: 'redis.example.com', port: '6379', tls: 'implicit' }, creds: { username: 'default', password: 'p-0123456789' }, env: { ACC_EGRESS_DNS_TIMEOUT_MS: '100' }, resolve: () => new Promise(() => {}) });
    expect((await broken.calls.execute('c1', 'redis', 'get-value', { key: 'k' })).failure).toMatch(/timed out/);
    expect(broken.rows.filter((r) => r.action === 'connector.host-refused')).toHaveLength(1);
  });
});
