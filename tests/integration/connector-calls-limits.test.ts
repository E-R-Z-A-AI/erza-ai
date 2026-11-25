import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeApp, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

interface Seen { method: string; url: URL; headers: http.IncomingHttpHeaders }
type Reply = { status: number; body: unknown; headers?: Record<string, string> };
const fake = { server: null as unknown as http.Server, origin: '', seen: [] as Seen[], reply: (_: Seen): Reply => ({ status: 404, body: {} }) };

beforeAll(async () => {
  fake.server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const seen = { method: req.method ?? '', url: new URL(req.url ?? '/', 'http://x'), headers: req.headers };
      fake.seen.push(seen);
      const r = fake.reply(seen);
      res.writeHead(r.status, { 'content-type': 'application/json', ...r.headers });
      res.end(JSON.stringify(r.body));
    });
  });
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', r));
  fake.origin = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
});
afterAll(() => { fake.server.close(); });
beforeEach(() => { fake.seen = []; });

const KEY = 'KEY-limits-0123456789';
const input = { type: 'object', properties: {} };

function boot(): TestApp {
  const dir = tempDir('limits-data');
  const services = path.join(dir, 'connections', 'services');
  fs.mkdirSync(services, { recursive: true });
  const def = {
    id: 'limited', name: 'Limited', category: 'other', icon: 'plug', docs: 'https://example.com/docs', baseUrl: fake.origin,
    auth: { kind: 'api_key', in: 'header', name: 'x-key' },
    limits: { buckets: { default: { perMinute: 6000 } }, concurrent: 2 },
    actions: [
      { id: 'list-items', title: 'List', summary: 'Lists items page by page', method: 'GET', path: '/items', input, untrusted: true, paginate: { mode: 'page', param: 'page', size: { param: 'per_page', value: 2 }, itemsPath: 'data' }, output: { extract: { items: 'data' } } },
      { id: 'list-cursor', title: 'List by cursor', summary: 'Lists items by cursor', method: 'GET', path: '/cursor', input, paginate: { mode: 'cursor', param: 'start', itemsPath: 'data', nextPath: 'more.next' } },
      { id: 'create-post', title: 'Create', summary: 'Creates a post and returns its id header', method: 'POST', path: '/posts', input, body: { a: 1 }, output: { headers: ['x-restli-id'] } },
      { id: 'send-note', title: 'Send', summary: 'Sends a note to other people', method: 'POST', path: '/notes', input, body: { a: 1 }, risky: 'send' },
      { id: 'read-thing', title: 'Read', summary: 'Reads a thing', method: 'GET', path: '/thing', input },
    ],
  };
  fs.writeFileSync(path.join(services, 'limited.json'), JSON.stringify(def));
  return makeApp({ ACC_VAULT_PASSPHRASE: 'limits test passphrase', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1', ACC_CONNECTION_RETRY_BASE_MS: '10', ACC_CONNECTION_ACTION_PAGES: '3', ACC_CONNECTION_ACTION_ITEMS: '5' }, undefined, dir);
}

async function connect(app: TestApp): Promise<void> {
  const store = app.services.serviceConnections.store;
  store.save({ id: 'lim', service: 'limited', name: 'lim', auth: 'api_key', settings: {}, scopes: [], createdAt: new Date().toISOString(), reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: false });
  await store.setCredentials('lim', { key: KEY });
}

describe('limits, retries and paging on the JSON path', () => {
  it('a paginated action reads pages and stops at the page cap', async () => {
    const app = boot();
    await connect(app);
    fake.reply = (s) => ({ status: 200, body: { data: [`p${s.url.searchParams.get('page')}a`, `p${s.url.searchParams.get('page')}b`].slice(0, s.url.searchParams.get('page') === '9' ? 0 : 2) } });
    const out = await app.services.serviceConnections.calls.execute('lim', 'limited', 'list-items', {});
    expect(out.ok).toBe(true);
    expect(fake.seen.map((s) => s.url.searchParams.get('page'))).toEqual(['1', '2', '3']);
    expect(fake.seen.every((s) => s.url.searchParams.get('per_page') === '2')).toBe(true);
    expect((out.output as { items: string[] }).items).toEqual(['p1a', 'p1b', 'p2a', 'p2b', 'p3a']);
  });

  it('a short page ends the walk, and a cursor walk follows the next value', async () => {
    const app = boot();
    await connect(app);
    fake.reply = (s) => ({ status: 200, body: s.url.pathname === '/items' ? { data: ['only'] } : { data: [s.url.searchParams.get('start') ?? 'first'], more: { next: s.url.searchParams.get('start') ? null : 'c2' } } });
    const short = await app.services.serviceConnections.calls.execute('lim', 'limited', 'list-items', {});
    expect((short.output as { items: string[] }).items).toEqual(['only']);
    expect(fake.seen).toHaveLength(1);
    const cursor = await app.services.serviceConnections.calls.execute('lim', 'limited', 'list-cursor', {});
    expect((cursor.output as { data: string[] }).data).toEqual(['first', 'c2']);
  });

  it('output.headers copies only the named headers', async () => {
    const app = boot();
    await connect(app);
    fake.reply = () => ({ status: 201, body: {}, headers: { 'x-restli-id': 'urn:li:share:1', 'x-other': 'no' } });
    const out = await app.services.serviceConnections.calls.execute('lim', 'limited', 'create-post', {});
    expect(out.output).toEqual({ _headers: { 'x-restli-id': 'urn:li:share:1' } });
  });

  it('a risky action after a 503 reaches the server once; a 429 is retried; a read retries a 503', async () => {
    const app = boot();
    await connect(app);
    fake.reply = () => ({ status: 503, body: { error: 'busy' } });
    const sent = await app.services.serviceConnections.calls.execute('lim', 'limited', 'send-note', {});
    expect(sent.ok).toBe(false);
    expect(fake.seen).toHaveLength(1);

    fake.seen = [];
    let n = 0;
    fake.reply = () => (n++ === 0 ? { status: 429, body: {}, headers: { 'retry-after': '0' } } : { status: 200, body: { ok: true } });
    expect((await app.services.serviceConnections.calls.execute('lim', 'limited', 'send-note', {})).ok).toBe(true);
    expect(fake.seen).toHaveLength(2);

    fake.seen = [];
    n = 0;
    fake.reply = () => (n++ < 2 ? { status: 503, body: {} } : { status: 200, body: { ok: true } });
    expect((await app.services.serviceConnections.calls.execute('lim', 'limited', 'read-thing', {})).ok).toBe(true);
    expect(fake.seen).toHaveLength(3);
  });

  it('a Retry-After past the longest wait fails and names it, and the key is in no answer', async () => {
    const app = boot();
    await connect(app);
    fake.reply = () => ({ status: 429, body: { echo: KEY }, headers: { 'retry-after': '3600' } });
    await expect(app.services.serviceConnections.calls.execute('lim', 'limited', 'read-thing', {})).rejects.toThrow(/wait 3600 s/);
    expect(fake.seen).toHaveLength(1);
    fake.reply = () => ({ status: 400, body: { echo: KEY } });
    expect(JSON.stringify(await app.services.serviceConnections.calls.execute('lim', 'limited', 'read-thing', {}))).not.toContain(KEY);
  });
});
