import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(import.meta.dirname, '../../server/src/features/executor/egress-proxy.mjs');
const GRANTED = ['0.0.0.0', '224.0.0.1', '169.254.169.254', '100.100.100.200', '[::ffff:a9fe:a9fe]', '[fe80::1]'];

const freePort = () => new Promise<number>((resolve) => { const s = net.createServer().listen(0, () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); }); });

const status = (port: number, host: string) => new Promise<number>((resolve) => {
  const req = http.request({ host: '127.0.0.1', port, path: `http://${host}/`, headers: { host }, timeout: 3000 }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
  req.on('timeout', () => { req.destroy(); resolve(-1); });
  req.on('error', () => resolve(-2));
  req.end();
});

describe('the code sandbox egress proxy', () => {
  let proxy: ChildProcess;
  let port: number;
  beforeAll(async () => {
    port = await freePort();
    proxy = spawn(process.execPath, [SCRIPT], { env: { ...process.env, PROXY_PORT: String(port), PROXY_ALLOW: GRANTED.join(',') }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((resolve) => proxy.stdout!.on('data', (d: Buffer) => { if (String(d).includes('ready')) resolve(); }));
  });
  afterAll(() => { proxy.kill(); });

  it.each(GRANTED)('never connects to %s, even when it is granted', async (host) => {
    expect(await status(port, host)).toBe(403);
  });

  it('refuses CONNECT to a granted metadata address', async () => {
    const answer = await new Promise<string>((resolve) => {
      const s = net.connect(port, '127.0.0.1', () => s.write('CONNECT 169.254.169.254:443 HTTP/1.1\r\nHost: x\r\n\r\n'));
      s.once('data', (d) => { resolve(String(d).split('\r\n')[0]!); s.destroy(); });
      s.setTimeout(3000, () => { resolve('timeout'); s.destroy(); });
    });
    expect(answer).toContain('403');
  });
});
