import fs from 'node:fs';
import http from 'node:http';
import type net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { egressFetch } from '../../server/src/features/workflows/standalone/egress.ts';

const standalone = path.resolve(import.meta.dirname, '../../server/src/features/workflows/standalone');
const shared = path.resolve(import.meta.dirname, '../../server/src/shared/net-guard');

let server: http.Server;
let base: string;
let port: number;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/to-unlisted') res.writeHead(302, { location: `http://localhost:${port}/ok` }).end();
    else if (req.url === '/to-listed') res.writeHead(302, { location: `http://127.0.0.1:${port}/ok` }).end();
    else res.writeHead(200).end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as net.AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});
afterAll(() => { server.close(); });

describe('runner egress', () => {
  it('calls a listed host', async () => {
    const res = await egressFetch(['127.0.0.1'])(`${base}/ok`);
    expect(await res.text()).toBe('ok');
  });

  it('refuses a host that is not listed', async () => {
    await expect(egressFetch(['example.com'])(`${base}/ok`)).rejects.toThrow(/not on this bundle's egress list/);
    await expect(egressFetch([])('http://example.com/')).rejects.toThrow(/egress list/);
  });

  it('refuses a private address that is not listed, and a listed name that resolves to one', async () => {
    await expect(egressFetch(['example.com'])('http://10.0.0.5/')).rejects.toThrow(/egress list/);
    await expect(egressFetch(['api.vendor.test'], async () => ['10.0.0.5'])('http://api.vendor.test/')).rejects.toThrow(/an address the runner never calls/);
  });

  it('refuses a link-local address even when it is listed', async () => {
    await expect(egressFetch(['169.254.169.254'])('http://169.254.169.254/latest/meta-data')).rejects.toThrow(/never calls/);
  });

  it('refuses a redirect to an unlisted host and returns one to a listed host without following it', async () => {
    const fetchIt = egressFetch(['127.0.0.1']);
    await expect(fetchIt(`${base}/to-unlisted`)).rejects.toThrow(/localhost is not on this bundle's egress list/);
    expect((await fetchIt(`${base}/to-listed`)).status).toBe(302);
  });

  it('refuses a scheme other than http and https', async () => {
    await expect(egressFetch(['127.0.0.1'])('file:///etc/passwd')).rejects.toThrow(/not allowed/);
  });

  it('ships an address classifier identical to the shared one', () => {
    expect(fs.readFileSync(path.join(standalone, 'address-class.ts'), 'utf8')).toBe(fs.readFileSync(path.join(shared, 'classify.ts'), 'utf8'));
  });
});
