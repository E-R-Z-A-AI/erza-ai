import http from 'node:http';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readTruncated } from '../../server/src/shared/read-capped.ts';
import { classifyAddress, guardedFetch, NetGuard } from '../../server/src/shared/net-guard/index.ts';

const guard = (map: Record<string, string[] | Error> = {}, privateHosts: string[] = []) => new NetGuard({
  privateHosts, dnsTimeoutMs: 200,
  resolve: async (h) => { const r = map[h]; if (r instanceof Error) throw r; if (!r) throw new Error('no such host'); return r; },
});
const pin = (g: NetGuard, u: string) => g.pin(new URL(u));

describe('address classes', () => {
  it.each([
    ['8.8.8.8', 'public'], ['2606:4700::1111', 'public'],
    ['127.0.0.1', 'private'], ['10.1.2.3', 'private'], ['172.16.0.1', 'private'], ['192.168.1.1', 'private'], ['100.64.0.1', 'private'], ['::1', 'private'], ['fd12::1', 'private'],
    ['::ffff:127.0.0.1', 'private'], ['::ffff:7f00:1', 'private'], ['::ffff:8.8.8.8', 'public'], ['64:ff9b::7f00:1', 'private'],
    ['169.254.169.254', 'forbidden'], ['::ffff:169.254.169.254', 'forbidden'], ['::ffff:a9fe:a9fe', 'forbidden'], ['0.0.0.0', 'forbidden'], ['::', 'forbidden'], ['::ffff:0.0.0.0', 'forbidden'],
    ['224.0.0.1', 'forbidden'], ['ff02::1', 'forbidden'], ['fe80::1', 'forbidden'], ['fd00:ec2::254', 'forbidden'], ['100.100.100.200', 'forbidden'], ['255.255.255.255', 'forbidden'],
    ['2002:a9fe:a9fe::1', 'forbidden'],
    ['fec0::1', 'private'], ['64:ff9b:1::1', 'forbidden'], ['2001:0:4136:e378:8000:63bf:3fff:fdd2', 'forbidden'], ['::ffff:0:7f00:1', 'private'], ['::ffff:0:a9fe:a9fe', 'forbidden'], ['::ffff:0:8.8.8.8', 'public'], ['not-an-ip', 'forbidden'],
  ])('%s is %s', (ip, kind) => expect(classifyAddress(ip)).toBe(kind));
});

describe('the guard', () => {
  it('refuses loopback and private literals, however they are written', async () => {
    const g = guard();
    for (const u of ['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://10.0.0.5/', 'http://2130706433/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://127.1/', 'http://192.168.0.1:8080/'])
      await expect(pin(g, u), u).rejects.toThrow();
  });

  it('refuses metadata, unspecified and multicast always, even for an opted-in host', async () => {
    const g = guard({ meta: ['169.254.169.254'] }, ['169.254.169.254', '0.0.0.0', 'meta']);
    for (const u of ['http://169.254.169.254/', 'http://0.0.0.0/', 'http://meta/', 'http://[::ffff:169.254.169.254]/', 'http://224.0.0.1/']) await expect(pin(g, u), u).rejects.toThrow(/never reaches/);
  });

  it('refuses a public name that resolves to a private address, and a mixed answer', async () => {
    const g = guard({ evil: ['10.0.0.9'], mixed: ['93.184.216.34', '10.0.0.9'] });
    await expect(pin(g, 'https://evil/')).rejects.toThrow(/private address/);
    await expect(pin(g, 'https://mixed/')).rejects.toThrow(/private address/);
  });

  it('refuses when the resolver throws, answers nothing, or is too slow', async () => {
    const slow = new NetGuard({ privateHosts: [], dnsTimeoutMs: 100, resolve: () => new Promise(() => {}) });
    await expect(pin(guard({ x: new Error('SERVFAIL') }), 'https://x/')).rejects.toThrow(/Could not resolve x safely: SERVFAIL/);
    await expect(pin(guard({ x: [] }), 'https://x/')).rejects.toThrow(/did not resolve/);
    await expect(pin(slow, 'https://x/')).rejects.toThrow(/timed out/);
  });

  it('refuses user names in the address and other schemes', async () => {
    const g = guard({ ok: ['93.184.216.34'] });
    await expect(pin(g, 'https://user:pw@ok/')).rejects.toThrow(/user name/);
    await expect(pin(g, 'https://a@ok/')).rejects.toThrow(/user name/);
    await expect(pin(g, 'file:///etc/passwd')).rejects.toThrow(/not allowed/);
    await expect(pin(g, 'ftp://ok/')).rejects.toThrow(/not allowed/);
  });

  it('allows a public name and returns the one address it checked', async () => {
    expect(await pin(guard({ ok: ['93.184.216.34', '93.184.216.35'] }), 'https://OK/x')).toEqual({ host: 'ok', address: '93.184.216.34' });
  });

  it('lets a listed host reach a private address, and no other', async () => {
    const g = guard({ ollama: ['127.0.0.1'], other: ['127.0.0.1'] }, ['ollama', 'localhost', '[::1]']);
    expect((await pin(g, 'http://ollama:11434/')).address).toBe('127.0.0.1');
    expect((await pin(guard({}, ['localhost']), 'http://127.0.0.1/').catch((e: Error) => e.message))).toMatch(/private address/);
    await expect(pin(g, 'http://other/')).rejects.toThrow(/private address/);
  });
});

describe('the pinned fetch', () => {
  let server: http.Server; let port: number; let seen: { host?: string; url?: string };
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      seen = { host: req.headers.host, url: req.url };
      if (req.url === '/redirect') { res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end(); return; }
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('connects to the checked address while Host keeps the name', async () => {
    const f = guardedFetch(guard({ 'fake.test': ['127.0.0.1'] }, ['fake.test']));
    const res = await f(`http://fake.test:${port}/a?b=1`, { method: 'POST', body: 'hi', headers: { 'x-k': 'v' } });
    expect(await res.json()).toEqual({ ok: true });
    expect(seen).toEqual({ host: `fake.test:${port}`, url: '/a?b=1' });
  });

  it('refuses the same name without the opt-in, before any connection', async () => {
    seen = {};
    await expect(guardedFetch(guard({ 'fake.test': ['127.0.0.1'] }))(`http://fake.test:${port}/`)).rejects.toThrow(/private address/);
    expect(seen).toEqual({});
  });

  it('returns a redirect instead of following it', async () => {
    const res = await guardedFetch(guard({ 'fake.test': ['127.0.0.1'] }, ['fake.test']))(`http://fake.test:${port}/redirect`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('http://127.0.0.1:1/');
  });
});

describe('response bombs and resets', () => {
  let server: http.Server;
  let port = 0;
  let socketClosed = false;
  const bomb = zlib.gzipSync(Buffer.alloc(50_000_000, 'a'));
  const idle = () => new Promise((r) => setTimeout(r, 200));
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/bomb') {
        res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': String(bomb.length) });
        res.end(bomb);
      } else if (req.url === '/slow') {
        req.socket.on('close', () => { socketClosed = true; });
        res.writeHead(200, { 'content-encoding': 'gzip' });
        res.write(bomb.subarray(0, bomb.length - 5));
      } else {
        res.writeHead(200, { 'content-length': '1000' });
        res.write('partial');
        setTimeout(() => res.socket?.destroy(), 20);
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => { server.close(); });
  const f = () => guardedFetch(guard({ 'fake.test': ['127.0.0.1'] }, ['fake.test']));

  it('reads a capped prefix of a decoded bomb and drops the stale length', async () => {
    const res = await f()(`http://fake.test:${port}/bomb`);
    expect(res.headers.get('content-length')).toBeNull();
    expect(res.headers.get('content-encoding')).toBeNull();
    expect(await readTruncated(res.body, 100, 5000)).toBe('a'.repeat(100));
  });

  it('closes the socket when the reader stops early', async () => {
    const res = await f()(`http://fake.test:${port}/slow`);
    expect(await readTruncated(res.body, 100, 5000)).toBe('a'.repeat(100));
    await idle();
    expect(socketClosed).toBe(true);
  });

  it('rejects, instead of hanging, when the connection is reset mid-body', async () => {
    const res = await f()(`http://fake.test:${port}/reset`);
    await expect(readTruncated(res.body, 100_000, 5000)).rejects.toThrow();
  });
});
