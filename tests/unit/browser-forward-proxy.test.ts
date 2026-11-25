import http from 'node:http';
import net from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { NetGuard, startForwardProxy, type ForwardProxy, type NetGuardOptions } from '../../server/src/shared/net-guard/index.ts';

let target: http.Server;
let targetPort = 0;
let hits = 0;
let proxy: ForwardProxy | null = null;

beforeAll(async () => {
  target = http.createServer((_req, res) => { res.end('hello'); });
  target.on('connection', () => { hits++; });
  await new Promise<void>((r) => target.listen(0, '127.0.0.1', () => r()));
  targetPort = (target.address() as net.AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => target.close(() => r())));
afterEach(async () => { await proxy?.close(); proxy = null; hits = 0; });

const basic = (p: ForwardProxy) => `Basic ${Buffer.from(`${p.username}:${p.password}`).toString('base64')}`;
const portOf = (p: ForwardProxy) => Number(new URL(p.server).port);

const get = (p: ForwardProxy, url: string, auth = true) => new Promise<{ status: number; body: string }>((resolve) => {
  const req = http.request({ host: '127.0.0.1', port: portOf(p), path: url, headers: { host: new URL(url).host, ...(auth ? { 'proxy-authorization': basic(p) } : {}) } }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; });
    res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
  });
  req.on('error', () => resolve({ status: -1, body: '' }));
  req.end();
});

const connect = (p: ForwardProxy, to: string, waitMs = 3000) => new Promise<string>((resolve) => {
  const s = net.connect(portOf(p), '127.0.0.1', () => s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\nProxy-Authorization: ${basic(p)}\r\n\r\n`));
  s.once('data', (d) => { resolve(String(d).split('\r\n')[0]!); s.destroy(); });
  s.setTimeout(waitMs, () => { resolve('no answer'); s.destroy(); });
  s.on('error', () => resolve('error'));
});

const ERZA_PORT = 4317;
const guard = (privateHosts: string[], resolve?: (h: string) => Promise<string[]>, erzaPort = ERZA_PORT) => new NetGuard({ privateHosts, dnsTimeoutMs: 2000, refusedPorts: [erzaPort], ...(resolve ? { resolve } : {}) });

describe('the browser forward proxy', () => {
  it('listens on loopback and asks for its own credentials', async () => {
    proxy = await startForwardProxy({ guard: guard([`127.0.0.1:${targetPort}`]) });
    expect(new URL(proxy.server).hostname).toBe('127.0.0.1');
    expect((await get(proxy, `http://127.0.0.1:${targetPort}/`, false)).status).toBe(407);
    expect(hits).toBe(0);
  });

  it('reaches a private host the project lists, and nothing else on this computer', async () => {
    const refusals: string[] = [];
    proxy = await startForwardProxy({ guard: guard([`127.0.0.1:${targetPort}`]), onRefused: (h) => refusals.push(h) });
    expect(await get(proxy, `http://127.0.0.1:${targetPort}/x`)).toEqual({ status: 200, body: 'hello' });
    expect(await connect(proxy, `127.0.0.1:${targetPort}`)).toBe('HTTP/1.1 200 Connection Established');
    hits = 0;
    expect((await get(proxy, `http://localhost:${targetPort}/`)).status).toBe(403);
    expect(refusals).toContain('localhost');
    expect(hits).toBe(0);
  });

  it("refuses ERZA's own port, metadata and the private network (AC-7)", async () => {
    const erza = http.createServer((_q, r) => r.end());
    let erzaHits = 0;
    erza.on('connection', () => { erzaHits++; });
    // A free port, not a fixed one: other programs on this computer may be connecting to any well-known port.
    await new Promise<void>((r) => erza.listen(0, '127.0.0.1', () => r()));
    const erzaPort = (erza.address() as net.AddressInfo).port;
    try {
      proxy = await startForwardProxy({ guard: guard([`127.0.0.1`], undefined, erzaPort) });
      for (const url of [`http://127.0.0.1:${erzaPort}/api/sessions`, 'http://169.254.169.254/latest/meta-data/', 'http://10.1.2.3/', 'http://[fe80::1]/', 'http://[::ffff:169.254.169.254]/']) {
        expect((await get(proxy, url)).status, url).toBe(403);
      }
      for (const to of [`127.0.0.1:${erzaPort}`, '169.254.169.254:443', '10.1.2.3:443', '[::1]:443']) expect(await connect(proxy, to), to).toMatch(/^HTTP\/1\.1 403/);
      expect(erzaHits).toBe(0);
    } finally { await new Promise<void>((r) => erza.close(() => r())); }
  });

  it('connects to the address it judged, so a name that rebinds to loopback is refused (AC-8)', async () => {
    let calls = 0;
    const resolve = async () => (++calls === 1 ? ['203.0.113.9'] : ['127.0.0.1']);
    proxy = await startForwardProxy({ guard: guard([], resolve) });
    expect(await connect(proxy, `rebind.example:${targetPort}`, 300)).not.toMatch(/403/);
    expect(await connect(proxy, `rebind.example:${targetPort}`)).toMatch(/^HTTP\/1\.1 403/);
    expect(hits).toBe(0);
  });

  it("refuses a name the project's policy refuses before looking it up", async () => {
    let looked = 0;
    proxy = await startForwardProxy({ guard: guard([], async () => { looked++; return ['203.0.113.9']; }), refuse: (u) => (u.hostname === 'blocked.example' ? 'Policy denies blocked.example.' : null) });
    expect(await connect(proxy, 'blocked.example:443')).toMatch(/^HTTP\/1\.1 403/);
    expect(looked).toBe(0);
  });

  it('says which refusals listing the host would lift: a private or local one, never metadata, ERZA itself or a policy refusal', async () => {
    const seen: [string, boolean][] = [];
    const g = new NetGuard({ privateHosts: [], dnsTimeoutMs: 2000, refusedPorts: [ERZA_PORT], loopbackNeedsPort: true });
    proxy = await startForwardProxy({ guard: g, refuse: (u) => (u.hostname === 'blocked.example' ? 'Policy denies it.' : null), onRefused: (h, _why, listable) => seen.push([h, listable]) });
    for (const to of [`localhost:${targetPort}`, '10.1.2.3:443', '169.254.169.254:443', `127.0.0.1:${ERZA_PORT}`, 'blocked.example:443']) expect(await connect(proxy, to), to).toMatch(/^HTTP\/1\.1 403/);
    expect(seen).toEqual([['localhost', true], ['10.1.2.3', true], ['169.254.169.254', false], ['127.0.0.1', false], ['blocked.example', false]]);
    expect(hits).toBe(0);
  });

  it('refuses addresses that are not plain http through the plain path', async () => {
    proxy = await startForwardProxy({ guard: guard([`127.0.0.1:${targetPort}`]) });
    expect((await get(proxy, `ftp://127.0.0.1:${targetPort}/`)).status).toBe(403);
    expect(hits).toBe(0);
  });

  it('answers its canary name itself, and only with its credentials', async () => {
    proxy = await startForwardProxy({ guard: guard([]), canary: { host: 'abc.erza-canary.invalid', token: 'proof' } });
    expect(await get(proxy, 'http://abc.erza-canary.invalid/')).toEqual({ status: 200, body: 'proof' });
    expect((await get(proxy, 'http://abc.erza-canary.invalid/', false)).status).toBe(407);
  });
});

describe('what the browser guard refuses on this computer (spec 44 review L1)', () => {
  const pin = (o: Partial<NetGuardOptions>, url: string, addresses: string[]) => new NetGuard({ privateHosts: [], dnsTimeoutMs: 2000, resolve: async () => addresses, ...o }).pin(new URL(url));

  it('a bare localhost entry does not open every local port; an entry with a port opens only that port', async () => {
    await expect(pin({ privateHosts: ['localhost'], loopbackNeedsPort: true }, 'http://localhost:9222/', ['127.0.0.1'])).rejects.toThrow(/only on a port the project lists/);
    await expect(pin({ privateHosts: ['127.0.0.1'], loopbackNeedsPort: true }, 'http://[::ffff:127.0.0.1]:9222/', ['::ffff:127.0.0.1'])).rejects.toThrow();
    await expect(pin({ privateHosts: ['localhost:5174'], loopbackNeedsPort: true }, 'http://localhost:5174/', ['127.0.0.1', '::1'])).resolves.toMatchObject({ address: '127.0.0.1' });
    await expect(pin({ privateHosts: ['localhost:5174'], loopbackNeedsPort: true }, 'http://localhost:5175/', ['127.0.0.1'])).rejects.toThrow();
    await expect(pin({ privateHosts: ['localhost'] }, 'http://localhost:9222/', ['127.0.0.1'])).resolves.toBeDefined();
  });

  it("ERZA's ports are refused on this computer's own addresses, even a public one", async () => {
    await expect(pin({ refusedPorts: [4517], ownAddresses: ['203.0.113.7'] }, 'http://me.example:4517/', ['203.0.113.7'])).rejects.toThrow(/ERZA's own port/);
    await expect(pin({ refusedPorts: [4517], ownAddresses: ['203.0.113.7'] }, 'http://me.example:443/', ['203.0.113.7'])).resolves.toBeDefined();
    await expect(pin({ refusedPorts: [4517] }, 'http://other.example:4517/', ['203.0.113.8'])).resolves.toBeDefined();
  });
});
