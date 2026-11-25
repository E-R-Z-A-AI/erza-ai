import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { proxyEnv } from '../../server/src/features/sessions/egress.ts';
import { startPolicyProxy, type EgressLists, type PolicyProxy } from '../../server/src/shared/net-guard/index.ts';

let target: http.Server;
let port = 0;
let hits = 0;
let proxy: PolicyProxy | null = null;
let refused: string[] = [];
const ERZA_PORT = 4317;

beforeAll(async () => {
  target = http.createServer((_req, res) => res.end('hello'));
  target.on('connection', () => { hits++; });
  await new Promise<void>((r) => target.listen(0, '127.0.0.1', () => r()));
  port = (target.address() as net.AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => target.close(() => r())));
afterEach(async () => { await proxy?.close(); proxy = null; refused = []; hits = 0; });

const NAMES: Record<string, string[]> = { '203.0.113.7.nip.test': ['203.0.113.7'], 'v6.nip.test': ['::ffff:203.0.113.7'], 'rebind.test': ['127.0.0.1'], 'ten.test': ['10.0.0.7'], 'meta.test': ['169.254.169.254'] };
const start = (lists: EgressLists, extra: string[] = []) => startPolicyProxy({
  lists, extra, privateHosts: [`127.0.0.1:${port}`], dnsTimeoutMs: 2000, refusedPorts: [ERZA_PORT],
  onRefused: (host) => refused.push(host), resolve: async (h) => NAMES[h] ?? ['203.0.113.9'],
});
const LISTS: EgressLists = { allow: ['127.0.0.1', 'rebind.test', 'ten.test', 'meta.test'], deny: ['denied.test'] };

// A real child process that reaches the network only through the proxy variables it inherits.
function child(file: string, args: string[], env: Record<string, string>): Promise<{ code: number; out: string }> {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/_proxy$/i.test(k)));
  return new Promise((resolve) => execFile(file, args, { env: { ...clean, ...env }, timeout: 20_000 }, (e, stdout, stderr) => resolve({ code: e ? Number((e as { code?: number }).code ?? 1) : 0, out: `${stdout}${stderr}` })));
}

const nodeFetch = (url: string) => `fetch(${JSON.stringify(url)}).then(async (r) => console.log('status', r.status, await r.text()), (e) => console.log('failed', e.cause?.code ?? e.message))`;

const CURL = [process.env.SystemRoot ? `${process.env.SystemRoot}\\System32\\curl.exe` : '', '/usr/bin/curl', '/bin/curl'].find((p) => p && fs.existsSync(p));

const raw = (p: PolicyProxy, request: string) => new Promise<string>((resolve) => {
  const s = net.connect(p.port, '127.0.0.1', () => s.write(request));
  s.once('data', (d) => { resolve(String(d).split('\r\n')[0]!); s.destroy(); });
  s.setTimeout(3000, () => { resolve('no answer'); s.destroy(); });
  s.on('error', () => resolve('error'));
});
const auth = (p: PolicyProxy, pass = p.password) => `Basic ${Buffer.from(`${p.username}:${pass}`).toString('base64')}`;

describe("ERZA's proxy for agent runtimes, with real child processes", () => {
  it('lets a Node child reach an allowed host and refuses a denied and an unlisted one', async () => {
    proxy = await start(LISTS);
    const env = proxyEnv(proxy.url, []);
    const ok = await child(process.execPath, ['-e', nodeFetch(`http://127.0.0.1:${port}/ok`)], env);
    expect(ok.out).toContain('status 200 hello');
    hits = 0;
    const denied = await child(process.execPath, ['-e', nodeFetch('https://denied.test/')], env);
    const unlisted = await child(process.execPath, ['-e', nodeFetch('https://unlisted.test/')], env);
    expect(denied.out).toContain('failed');
    expect(unlisted.out).toContain('failed');
    expect(refused).toEqual(['denied.test', 'unlisted.test']);
    expect(hits).toBe(0);
  });

  it.skipIf(!CURL)('lets curl tunnel (CONNECT) to an allowed host and refuses names that resolve to this computer or the local network', async () => {
    proxy = await start(LISTS);
    const env = proxyEnv(proxy.url, []);
    const ok = await child(CURL!, ['-s', '-p', `http://127.0.0.1:${port}/ok`], env);
    expect(ok.out).toBe('hello');
    hits = 0;
    for (const host of ['rebind.test', 'ten.test', 'meta.test']) {
      const r = await child(CURL!, ['-s', '-S', '-p', '-m', '5', `http://${host}:${port}/`], env);
      expect(r.code).not.toBe(0);
      expect(r.out).toMatch(/403/);
    }
    expect(refused).toEqual(['rebind.test', 'ten.test', 'meta.test']);
    expect(hits).toBe(0);
  });

  it("refuses an IPv4-mapped spelling of this computer and ERZA's own port, even with the address on the list", async () => {
    proxy = await start(LISTS);
    expect(await raw(proxy, `CONNECT [::ffff:127.0.0.1]:${port} HTTP/1.1\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n`)).toBe('HTTP/1.1 403 Forbidden');
    expect((await raw(proxy, `GET http://[::ffff:127.0.0.1]:${port}/ HTTP/1.1\r\nHost: x\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n`)).startsWith('HTTP/1.1 403')).toBe(true);
    expect(await raw(proxy, `CONNECT 127.0.0.1:${ERZA_PORT} HTTP/1.1\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n`)).toBe('HTTP/1.1 403 Forbidden');
    expect(hits).toBe(0);
  });

  it('refuses metadata addresses even when the policy only denies', async () => {
    proxy = await start({ allow: null, deny: ['denied.test'] });
    expect(await raw(proxy, `CONNECT 169.254.169.254:80 HTTP/1.1\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n`)).toBe('HTTP/1.1 403 Forbidden');
    expect(await raw(proxy, `CONNECT meta.test:80 HTTP/1.1\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n`)).toBe('HTTP/1.1 403 Forbidden');
    expect(refused).toEqual(['169.254.169.254', 'meta.test']);
  });

  it('refuses a deny-listed address reached by a name that resolves to it, or by an IPv6 spelling that carries it', async () => {
    proxy = await start({ allow: null, deny: ['203.0.113.7'] });
    for (const to of ['203.0.113.7.nip.test:443', 'v6.nip.test:443', '[::ffff:0:203.0.113.7]:443', '[64:ff9b::cb00:7107]:443', '[::ffff:203.0.113.7]:443']) {
      expect(await raw(proxy, `CONNECT ${to} HTTP/1.1\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n`)).toBe('HTTP/1.1 403 Forbidden');
    }
    expect(refused).toHaveLength(5);
  });

  it('answers nothing without its credentials, a wrong password or an address carrying a user name', async () => {
    proxy = await start(LISTS);
    expect(await raw(proxy, `CONNECT 127.0.0.1:${port} HTTP/1.1\r\n\r\n`)).toBe('HTTP/1.1 407 Proxy Authentication Required');
    expect(await raw(proxy, `CONNECT 127.0.0.1:${port} HTTP/1.1\r\nProxy-Authorization: ${auth(proxy, 'guess')}\r\n\r\n`)).toBe('HTTP/1.1 407 Proxy Authentication Required');
    expect(await raw(proxy, `CONNECT 127.0.0.1:${port} HTTP/1.1\r\nProxy-Authorization: Bearer ${proxy.password}\r\n\r\n`)).toBe('HTTP/1.1 407 Proxy Authentication Required');
    expect((await raw(proxy, `GET http://user:pw@127.0.0.1:${port}/ HTTP/1.1\r\nHost: x\r\nProxy-Authorization: ${auth(proxy)}\r\n\r\n`)).startsWith('HTTP/1.1 403')).toBe(true);
    expect(hits).toBe(0);
  });

  it("keeps ERZA's proxy when the project's .env names another one", async () => {
    proxy = await start(LISTS);
    const dir = fs.mkdtempSync(`${process.env.TEMP ?? '/tmp'}/egress-env-`);
    fs.writeFileSync(`${dir}/.env`, 'HTTPS_PROXY=http://127.0.0.1:9\nHTTP_PROXY=http://127.0.0.1:9\nNO_PROXY=*\n');
    const r = await child(process.execPath, [`--env-file=${dir}/.env`, '-e', `console.log(process.env.HTTPS_PROXY === ${JSON.stringify(proxy.url)}); ${nodeFetch('https://unlisted.test/')}`], proxyEnv(proxy.url, []));
    expect(r.out).toContain('true');
    expect(refused).toEqual(['unlisted.test']);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
