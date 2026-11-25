import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classifyAddress } from '../../server/src/shared/net-guard/classify.ts';
import { tempDir } from '../support/fixture.ts';

const SCRIPT = path.resolve(import.meta.dirname, '../../server/src/features/executor/egress-proxy.mjs');
const { addressClass } = (await import(pathToFileURL(SCRIPT).href)) as { addressClass: (ip: string) => string };
const PRIVATE_HOSTS = ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.1', '100.64.0.1', '[::1]', '[fd00::1]', '[::ffff:192.168.1.1]', 'localhost'];
const FORBIDDEN_HOSTS = ['169.254.169.254', '0.0.0.0'];

const freePort = () => new Promise<number>((resolve) => { const s = net.createServer().listen(0, () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); }); });

async function start(env: Record<string, string>) {
  const port = await freePort();
  const child = spawn(process.execPath, [SCRIPT], { env: { ...process.env, PROXY_PORT: String(port), ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve) => child.stdout!.on('data', (d: Buffer) => { if (String(d).includes('ready')) resolve(); }));
  return { child, port };
}

const status = (port: number, host: string, targetPort = 80) => new Promise<number>((resolve) => {
  const target = `${host}${targetPort === 80 ? '' : `:${targetPort}`}`;
  const req = http.request({ host: '127.0.0.1', port, path: `http://${target}/`, headers: { host: target }, timeout: 3000 }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
  req.on('timeout', () => { req.destroy(); resolve(-1); });
  req.on('error', () => resolve(-2));
  req.end();
});

const connect = (port: number, target: string) => new Promise<string>((resolve) => {
  const s = net.connect(port, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: x\r\n\r\n`));
  s.once('data', (d) => { resolve(String(d).split('\r\n')[0]!); s.destroy(); });
  s.setTimeout(3000, () => { resolve('timeout'); s.destroy(); });
  s.on('error', () => resolve('error'));
});

describe('the code sandbox egress proxy and private addresses', () => {
  let target: http.Server;
  let targetPort: number;
  const proxies: ChildProcess[] = [];
  beforeAll(async () => {
    target = http.createServer((_, res) => res.end('local-target'));
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    targetPort = (target.address() as net.AddressInfo).port;
  });
  afterAll(() => { target.close(); for (const p of proxies) p.kill(); });
  const run = async (env: Record<string, string>) => { const p = await start(env); proxies.push(p.child); return p.port; };

  describe('granted but not on the private list', () => {
    let port: number;
    beforeAll(async () => { port = await run({ PROXY_ALLOW: PRIVATE_HOSTS.join(',') }); });
    it.each(PRIVATE_HOSTS)('refuses %s for a plain request', async (host) => { expect(await status(port, host)).toBe(403); });
    it.each(PRIVATE_HOSTS)('refuses %s for CONNECT', async (host) => { expect(await connect(port, `${host}:443`)).toContain('403'); });
    it('says where to list it in the refusal', async () => {
      const body = await new Promise<string>((resolve) => http.get({ host: '127.0.0.1', port, path: 'http://10.0.0.5/', headers: { host: '10.0.0.5' } }, (r) => { let t = ''; r.on('data', (d) => (t += d)); r.on('end', () => resolve(t)); }));
      expect(body).toContain('10.0.0.5');
      expect(body).toContain("project's private hosts");
    });
  });

  it('reaches a local server when the name is on the private list, and refuses the same name otherwise', async () => {
    const granted = `localhost:${targetPort}`;
    const open = await run({ PROXY_ALLOW: granted, PROXY_PRIVATE: 'localhost' });
    expect(await status(open, 'localhost', targetPort)).toBe(200);
    const shut = await run({ PROXY_ALLOW: granted });
    expect(await status(shut, 'localhost', targetPort)).toBe(403);
  });

  it('reaches a local server when the literal is on the private list', async () => {
    const port = await run({ PROXY_ALLOW: `127.0.0.1:${targetPort}`, PROXY_PRIVATE: '127.0.0.1' });
    expect(await status(port, '127.0.0.1', targetPort)).toBe(200);
    expect(await connect(port, `127.0.0.1:${targetPort}`)).toContain('200');
  });

  it("never reaches ERZA's own ports on a private address, even when the host is listed", async () => {
    const port = await run({ PROXY_ALLOW: `127.0.0.1:${targetPort}`, PROXY_PRIVATE: '127.0.0.1', PROXY_REFUSED_PORTS: `4517,${targetPort}` });
    expect(await status(port, '127.0.0.1', targetPort)).toBe(403);
    expect(await connect(port, `127.0.0.1:${targetPort}`)).toContain('403');
  });

  it('keeps a host:port entry to that port', async () => {
    const port = await run({ PROXY_ALLOW: `localhost:${targetPort}`, PROXY_PRIVATE: `localhost:${targetPort}` });
    expect(await status(port, 'localhost', targetPort)).toBe(200);
    const other = await run({ PROXY_ALLOW: `localhost:${targetPort}`, PROXY_PRIVATE: `localhost:${targetPort + 1}` });
    expect(await status(other, 'localhost', targetPort)).toBe(403);
  });

  it('keeps the private list to the host it names', async () => {
    const port = await run({ PROXY_ALLOW: `127.0.0.1:${targetPort},10.0.0.5`, PROXY_PRIVATE: '127.0.0.1' });
    expect(await status(port, '10.0.0.5')).toBe(403);
  });

  it.each(FORBIDDEN_HOSTS)('never connects to %s, even when it is on the private list', async (host) => {
    const port = await run({ PROXY_ALLOW: host, PROXY_PRIVATE: host });
    expect(await status(port, host)).toBe(403);
    expect(await connect(port, `${host}:443`)).toContain('403');
  });

  it('reads the pooled lists at request time: refused before the file names the host, allowed after', async () => {
    const dir = tempDir('proxy-pool');
    const allow = path.join(dir, 'hosts');
    const priv = path.join(dir, 'private');
    const port = await run({ PROXY_ALLOW_FILE: allow, PROXY_PRIVATE_FILE: priv });
    expect(await status(port, '127.0.0.1', targetPort)).toBe(403);
    fs.writeFileSync(allow, `127.0.0.1:${targetPort}`);
    expect(await status(port, '127.0.0.1', targetPort)).toBe(403);
    fs.writeFileSync(priv, '127.0.0.1');
    expect(await status(port, '127.0.0.1', targetPort)).toBe(200);
  });
});

describe('the proxy and the shared net guard agree', () => {
  const ADDRESSES = [
    '0.0.0.0', '0.255.255.255', '1.0.0.0', '8.8.8.8', '9.255.255.255', '10.0.0.0', '10.255.255.255', '11.0.0.0', '100.63.255.255', '100.64.0.0', '100.127.255.255', '100.128.0.0',
    '100.100.100.200', '127.0.0.1', '169.253.255.255', '169.254.169.254', '172.15.255.255', '172.16.0.0', '172.31.255.255', '172.32.0.0', '192.0.0.1', '192.168.0.1', '192.169.0.0',
    '198.17.255.255', '198.18.0.0', '198.19.255.255', '198.20.0.0', '223.255.255.255', '224.0.0.1', '255.255.255.255',
    '::', '::1', '::2', '2606:4700::1', 'fc00::1', 'fd12::1', 'fe80::1', 'fec0::1', 'ff02::1', 'fd00:ec2::254', '2001::1', '2001:db8::1',
    '::ffff:127.0.0.1', '::ffff:8.8.8.8', '::ffff:a9fe:a9fe', '::127.0.0.1', '64:ff9b::7f00:1', '64:ff9b::808:808', '64:ff9b:1::1', '2002:7f00:1::', '2002:808:808::',
    'not-an-ip', '1.2.3', '::g', '1::2::3', '',
  ];
  it.each(ADDRESSES)('gives the same answer for %j', (ip) => { expect(addressClass(ip)).toBe(classifyAddress(ip)); });
});
