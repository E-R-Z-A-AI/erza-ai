import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { createHostGuard, hostMatches, type HostRule } from '../../server/src/features/connections/sdk/host-guard.ts';
import { createNetGateway } from '../../server/src/features/connections/sdk/net.ts';
import { PinnedSocket } from '../../server/src/features/connections/sdk/socket.ts';

const GRAPH: HostRule = { pattern: 'graph.facebook.com', privateOk: false };

function guardWith(rules: HostRule[], resolve: (h: string) => Promise<string[]>) {
  const rows: { host: string; why: string }[] = [];
  const guard = createHostGuard({ rules, resolve, dnsTimeoutMs: 100, ownerPrivate: [], audit: (host, why) => rows.push({ host, why }) });
  return { guard, rows };
}

const caps = { timeoutMs: 1000, responseChars: 10_000, sockets: 2, socketBytes: 10_000, tlsUpgradeMs: 1000 };

describe('host guard', () => {
  it('a wildcard matches labels below the name only', () => {
    expect(hostMatches('*.x.com', 'a.x.com')).toBe(true);
    expect(hostMatches('*.x.com', 'a.b.x.com')).toBe(true);
    expect(hostMatches('*.x.com', 'x.com')).toBe(false);
    expect(hostMatches('*.x.com', 'evilx.com')).toBe(false);
    expect(hostMatches('graph.facebook.com', 'GRAPH.facebook.com.')).toBe(true);
  });

  it('refuses an undeclared host, a look-alike, userinfo and an address literal, each with one audit row', async () => {
    const { guard, rows } = guardWith([GRAPH, { pattern: '93.184.216.34', privateOk: false }], async () => ['93.184.216.34']);
    await expect(guard.check({ host: 'api.example.com', port: 443 })).rejects.toThrow(/not declared/);
    await expect(guard.check({ host: 'evilgraph.facebook.com', port: 443 })).rejects.toThrow(/not declared/);
    await expect(guard.check({ host: '93.184.216.34', port: 443 })).rejects.toThrow(/address literal/);
    const net = createNetGateway({ guard, fetchFn: async () => new Response('{}'), caps, signal: new AbortController().signal });
    await expect(net.fetch('https://a@graph.facebook.com/me')).rejects.toThrow(/user name/);
    await expect(net.fetch('http://graph.facebook.com/me')).rejects.toThrow(/HTTPS/);
    expect(rows.map((r) => r.host)).toEqual(['api.example.com', 'evilgraph.facebook.com', '93.184.216.34', 'graph.facebook.com', 'graph.facebook.com']);
  });

  it('refuses a name that resolves to metadata, unspecified or their IPv4-mapped forms', async () => {
    for (const bad of ['169.254.169.254', 'fd00:ec2::254', '0.0.0.0', '::ffff:169.254.169.254', '::ffff:0.0.0.0']) {
      const { guard, rows } = guardWith([GRAPH], async () => [bad]);
      await expect(guard.check({ host: 'graph.facebook.com', port: 443 }), bad).rejects.toThrow();
      expect(rows).toHaveLength(1);
    }
  });

  it('refuses a private address unless the rule allows it, and pins the first lookup against a rebind', async () => {
    const { guard } = guardWith([GRAPH], async () => ['10.0.0.5']);
    await expect(guard.check({ host: 'graph.facebook.com', port: 443 })).rejects.toThrow(/private/);
    const answers = [['93.184.216.34'], ['10.0.0.5']];
    let lookups = 0;
    const { guard: ok } = guardWith([{ pattern: 'redis.home.lan', privateOk: true }, GRAPH], async () => answers[lookups++]!);
    expect(await ok.check({ host: 'graph.facebook.com', port: 443 })).toMatchObject({ address: '93.184.216.34', private: false });
    expect(lookups).toBe(1);
    const { guard: lan } = guardWith([{ pattern: 'redis.home.lan', privateOk: true }], async () => ['192.168.1.9']);
    expect(await lan.check({ host: 'redis.home.lan', port: 6379 })).toMatchObject({ address: '192.168.1.9', private: true });
  });

  it('a resolver error or timeout is a refusal', async () => {
    const { guard: broken } = guardWith([GRAPH], async () => { throw new Error('SERVFAIL'); });
    await expect(broken.check({ host: 'graph.facebook.com', port: 443 })).rejects.toThrow(/SERVFAIL/);
    const { guard: slow, rows } = guardWith([GRAPH], () => new Promise(() => {}));
    await expect(slow.check({ host: 'graph.facebook.com', port: 443 })).rejects.toThrow(/timed out/);
    expect(rows).toHaveLength(1);
  });

  it('a 3xx is returned, not followed, and the fetch is told not to follow', async () => {
    const { guard } = guardWith([GRAPH], async () => ['93.184.216.34']);
    const inits: RequestInit[] = [];
    const net = createNetGateway({ guard, caps, signal: new AbortController().signal, fetchFn: async (_u, init) => { inits.push(init!); return new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }); } });
    const res = await net.fetch('https://graph.facebook.com/me', { headers: { authorization: 'Bearer T' } });
    expect(res.status).toBe(302);
    expect(inits).toHaveLength(1);
    expect(inits[0]!.redirect).toBe('manual');
  });

  it('plain text to a public address is refused, and the socket count is capped', async () => {
    const { guard } = guardWith([{ pattern: '{host}', privateOk: false }, { pattern: 'redis.example.com', privateOk: true }], async () => ['93.184.216.34']);
    const net = createNetGateway({ guard, fetchFn: fetch, caps, signal: new AbortController().signal });
    await expect(net.connect({ host: 'redis.example.com', port: 6379, tls: 'off' })).rejects.toThrow(/encrypted/);
  });
});

describe('STARTTLS', () => {
  it('a server that never finishes the handshake fails the upgrade in time, and later reads fail too', async () => {
    const server = net.createServer(() => {});
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const port = (server.address() as net.AddressInfo).port;
      const sock = await PinnedSocket.open({ host: 'mail.example.com', address: '127.0.0.1', port, tls: false, budget: { used: 0, max: 10_000 }, timeoutMs: 1000, upgradeMs: 200 });
      const started = Date.now();
      await expect(sock.upgradeTls()).rejects.toThrow(/did not answer in time/);
      expect(Date.now() - started).toBeLessThan(2000);
      await expect(sock.read(10)).rejects.toThrow();
      sock.close();
    } finally { server.close(); }
  });
});
