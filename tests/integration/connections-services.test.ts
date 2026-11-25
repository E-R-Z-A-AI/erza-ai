import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Poller } from '../../server/src/features/connections/poller.ts';
import { signV4 } from '../../server/src/features/connections/sigv4.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

interface Seen { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }
const fake = { server: null as unknown as http.Server, origin: '', seen: [] as Seen[], reply: (_: Seen): { status: number; type: string; body: string } => ({ status: 404, type: 'text/plain', body: '' }) };

beforeAll(async () => {
  fake.server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString() };
      fake.seen.push(seen);
      const r = fake.reply(seen);
      res.writeHead(r.status, { 'content-type': r.type });
      res.end(r.body);
    });
  });
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', r));
  fake.origin = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
});
afterAll(() => { fake.server.close(); });
beforeEach(() => { fake.seen = []; fake.reply = () => ({ status: 404, type: 'text/plain', body: '' }); });

const builtIn = (id: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, `../../server/src/features/connections/services/${id}.json`), 'utf8')) as Record<string, unknown>;

function boot(copies: string[] = []): TestApp {
  const dir = tempDir('svc-data');
  const services = path.join(dir, 'connections', 'services');
  fs.mkdirSync(services, { recursive: true });
  for (const id of copies) fs.writeFileSync(path.join(services, `${id}-test.json`), JSON.stringify({ ...builtIn(id), id: `${id}-test`, baseUrl: fake.origin }));
  return makeApp({ ACC_VAULT_PASSPHRASE: 'service tests passphrase', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1,localhost' }, undefined, dir);
}

async function connect(app: TestApp, id: string, service: string, auth: 'bearer' | 'basic' | 'none' | 'aws_sigv4', settings: Record<string, string>, creds: Record<string, string>): Promise<void> {
  const store = app.services.serviceConnections.store;
  store.save({ id, service, name: id, auth, settings, scopes: [], createdAt: new Date().toISOString(), reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: Boolean(creds.signingSecret) });
  await store.setCredentials(id, creds);
}

const calls = (app: TestApp) => app.services.serviceConnections.calls;

describe('Stripe over the framework', () => {
  const KEY = 'rk_test_SECRETKEY123456';

  it('sends form-encoded bodies with the key, and a refund waits for approval before anything is sent', async () => {
    const app = boot(['stripe']);
    await connect(app, 'st', 'stripe-test', 'bearer', {}, { token: KEY });
    fake.reply = () => ({ status: 200, type: 'application/json', body: JSON.stringify({ id: 're_1', status: 'succeeded', amount: 500 }) });

    expect(calls(app).describe('st', 'stripe-test', 'refund', { payment_intent: 'pi_1', amount: 500 }).risky).toBe('send');
    expect(fake.seen).toHaveLength(0);

    const out = await calls(app).execute('st', 'stripe-test', 'refund', { payment_intent: 'pi_1', amount: 500 });
    expect(out.output).toEqual({ id: 're_1', status: 'succeeded', amount: 500 });
    expect(fake.seen[0]).toMatchObject({ method: 'POST', url: '/v1/refunds', body: 'payment_intent=pi_1&amount=500' });
    expect(fake.seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(fake.seen[0]!.headers['content-type']).toBe('application/x-www-form-urlencoded');
  });

  it('never repeats the key in a failure, whatever the provider echoes', async () => {
    const app = boot(['stripe']);
    await connect(app, 'st', 'stripe-test', 'bearer', {}, { token: KEY });
    fake.reply = (s) => ({ status: 401, type: 'application/json', body: JSON.stringify({ error: { message: `Invalid API Key provided: ${String(s.headers.authorization).slice(7)}` } }) });
    const out = await calls(app).execute('st', 'stripe-test', 'list-customers', {});
    expect(out.ok).toBe(false);
    expect(out.failure).not.toContain(KEY);
    expect(JSON.stringify(out)).not.toContain(KEY);
  });

  it('verifies a Stripe webhook end to end: the scheme, a tampered body and an old timestamp', async () => {
    const app = boot();
    const secret = 'whsec_integration_1';
    await connect(app, 'stripe', 'stripe', 'bearer', {}, { token: 'rk_x_12345678', signingSecret: secret });
    const body = JSON.stringify({ id: 'evt_9', type: 'payment_intent.succeeded', data: { object: { id: 'pi_1' } } });
    const send = (b: string, t: number, key = secret) => app.request('/hooks/services/stripe', { method: 'POST', token: null, body: b, headers: { 'stripe-signature': `t=${t},v1=${createHmac('sha256', key).update(`${t}.${body}`).digest('hex')}` } });
    const now = Math.floor(Date.now() / 1000);
    expect((await send(body, now)).status).toBe(202);
    expect((await send(`${body} `, now)).status).toBe(401);
    expect((await send(body, now, 'wrong')).status).toBe(401);
    const old = await send(body, now - 3_600);
    expect(old.status).toBe(401);
    expect(((await old.json()) as { code?: string }).code).toBe('webhook-replay');
  });
});

describe('Zendesk and HubSpot over the framework', () => {
  it('uses basic credentials and keeps them out of failures', async () => {
    const app = boot(['zendesk']);
    await connect(app, 'zd', 'zendesk-test', 'basic', { subdomain: 'x' }, { username: 'anna@example.com/token', password: 'ZD-PASSWORD-9999' });
    fake.reply = (s) => ({ status: 403, type: 'text/plain', body: `denied for ${s.headers.authorization} and ${Buffer.from(String(s.headers.authorization).slice(6), 'base64').toString()}` });
    const out = await calls(app).execute('zd', 'zendesk-test', 'search', { query: 'type:ticket' });
    expect(out.failure).toBeTruthy();
    expect(JSON.stringify(out)).not.toContain('ZD-PASSWORD-9999');
    expect(JSON.stringify(out)).not.toContain(Buffer.from('anna@example.com/token:ZD-PASSWORD-9999').toString('base64'));
  });

  it('polls HubSpot with a POST body, and a contact changed again starts again', async () => {
    const app = boot(['hubspot']);
    await connect(app, 'hs', 'hubspot-test', 'bearer', {}, { token: 'pat-hubspot-1234' });
    const delivered: string[] = [];
    const { catalog, store, config } = { ...app.services.serviceConnections, config: app.config };
    const poller = new Poller({ config, catalog, store, calls: calls(app), warn: () => {}, listening: async () => true, deliver: async (e) => { delivered.push(e.key); return 1; } });
    let results = [{ id: '1', updatedAt: 't1' }];
    fake.reply = () => ({ status: 200, type: 'application/json', body: JSON.stringify({ results }) });
    await poller.tick(true);
    expect(delivered).toEqual([]);
    expect(fake.seen[0]).toMatchObject({ method: 'POST', url: '/crm/v3/objects/contacts/search' });
    expect(JSON.parse(fake.seen[0]!.body).sorts[0]).toEqual({ propertyName: 'lastmodifieddate', direction: 'DESCENDING' });
    results = [{ id: '1', updatedAt: 't2' }, { id: '1', updatedAt: 't1' }];
    await poller.tick(true);
    await poller.tick(true);
    expect(delivered).toEqual(['1:t2']);
  });
});

describe('RSS and Atom polling', () => {
  const rss = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title>${items}</channel></rss>`;
  const item = (guid: string | null, link: string) => `<item>${guid ? `<guid isPermaLink="false">${guid}</guid>` : ''}<title>T ${link}</title><link>${link}</link></item>`;

  function watch(app: TestApp): { poller: Poller; delivered: { key: string; trigger: string; payload: unknown }[] } {
    const delivered: { key: string; trigger: string; payload: unknown }[] = [];
    const { catalog, store, config } = { ...app.services.serviceConnections, config: app.config };
    return { delivered, poller: new Poller({ config, catalog, store, calls: calls(app), warn: () => {}, listening: async () => true, deliver: async (e) => { delivered.push({ key: e.key, trigger: e.trigger, payload: e.payload }); return 1; } }) };
  }

  it('notes what exists first, then starts once per new guid (or link when there is none), through restarts', async () => {
    const app = boot();
    await connect(app, 'feed', 'rss', 'none', { origin: fake.origin, feed_path: 'blog/feed.xml' }, {});
    let body = rss(item('g1', 'https://x.test/1'));
    fake.reply = () => ({ status: 200, type: 'application/rss+xml; charset=utf-8', body });
    const { poller, delivered } = watch(app);

    expect(await poller.tick(true)).toBe(0);
    expect(fake.seen[0]!.url).toBe('/blog/feed.xml');

    body = rss(item('g2', 'https://x.test/2') + item('g1', 'https://x.test/1'));
    expect(await poller.tick(true)).toBe(1);
    body = rss(item(null, 'https://x.test/3') + item('g2', 'https://x.test/2') + item('g1', 'https://x.test/1'));
    expect(await poller.tick(true)).toBe(1);
    expect(await poller.tick(true)).toBe(0);
    expect(await watch(app).poller.tick(true)).toBe(0);
    expect(delivered.map((d) => d.key)).toEqual(['g2', 'https://x.test/3']);
    expect(delivered.every((d) => d.trigger === 'new-rss-item')).toBe(true);
  });

  it('handles a feed of a single item and an Atom feed', async () => {
    const app = boot();
    await connect(app, 'feed', 'rss', 'none', { origin: fake.origin, feed_path: 'atom.xml' }, {});
    const atom = (...ids: string[]) => `<feed xmlns="http://www.w3.org/2005/Atom">${ids.map((i) => `<entry><id>${i}</id><title>t</title><link href="https://x.test/${i}"/></entry>`).join('')}</feed>`;
    let body = atom('a');
    fake.reply = () => ({ status: 200, type: 'application/atom+xml', body });
    const { poller, delivered } = watch(app);
    expect(await poller.tick(true)).toBe(0);
    body = atom('b', 'a');
    expect(await poller.tick(true)).toBe(1);
    expect(delivered).toMatchObject([{ key: 'b', trigger: 'new-atom-entry' }]);
  });
});

describe('S3-compatible storage', () => {
  const ACCESS = 'AKIATESTACCESS12345';
  const SECRET = 'S3-SECRET-VALUE-abcdef123456';
  const settings = () => ({ endpoint: fake.origin, region: 'eu-west-1', bucket: 'my-bucket' });

  it('signs every request so that the server can recompute the same signature', async () => {
    const app = boot();
    await connect(app, 's3', 's3', 'aws_sigv4', settings(), { username: ACCESS, password: SECRET });
    fake.reply = () => ({ status: 200, type: 'application/xml', body: '<ListBucketResult><Contents><Key>a.txt</Key><LastModified>2026-01-01T00:00:00.000Z</LastModified></Contents><Contents><Key>b.txt</Key><LastModified>2026-01-02T00:00:00.000Z</LastModified></Contents></ListBucketResult>' });
    const out = await calls(app).execute('s3', 's3', 'list-objects', { prefix: 'logs/' });
    expect((out.output as { Key: string }[]).map((c) => c.Key)).toEqual(['a.txt', 'b.txt']);

    const seen = fake.seen[0]!;
    expect(seen.url).toBe('/my-bucket?list-type=2&prefix=logs%2F');
    const auth = String(seen.headers.authorization);
    const signed = /SignedHeaders=([^,]+)/.exec(auth)![1]!.split(';').filter((h) => h !== 'host');
    const stamp = String(seen.headers['x-amz-date']);
    const again = signV4({ accessKey: ACCESS, secretKey: SECRET, region: 'eu-west-1', service: 's3', now: new Date(`${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`) },
      { method: 'GET', url: `${fake.origin}${seen.url}`, headers: Object.fromEntries(signed.filter((h) => h !== 'x-amz-date' && h !== 'x-amz-content-sha256').map((h) => [h, String(seen.headers[h])])), body: undefined });
    expect(again.authorization).toBe(auth);
    expect(auth).not.toContain(SECRET);
  });

  it('reads and writes text objects with raw bodies and nested keys', async () => {
    const app = boot();
    await connect(app, 's3', 's3', 'aws_sigv4', settings(), { username: ACCESS, password: SECRET });
    fake.reply = (s) => (s.method === 'GET' ? { status: 200, type: 'text/plain', body: 'hello' } : { status: 200, type: 'text/plain', body: '' });
    expect((await calls(app).execute('s3', 's3', 'get-text-object', { key: 'dir/a b.txt' })).output).toBe('hello');
    expect(fake.seen[0]!.url).toBe('/my-bucket/dir/a%20b.txt');

    expect(calls(app).describe('s3', 's3', 'put-text-object', { key: 'k', content: 'x' }).risky).toBe('delete');
    await calls(app).execute('s3', 's3', 'put-text-object', { key: 'dir/new.txt', content: 'payload text' });
    expect(fake.seen[1]).toMatchObject({ method: 'PUT', url: '/my-bucket/dir/new.txt', body: 'payload text' });
    expect(fake.seen[1]!.headers['x-amz-content-sha256']).toHaveLength(64);
  });

  it('presigns a link without any request and without the secret in it', async () => {
    const app = boot();
    await connect(app, 's3', 's3', 'aws_sigv4', settings(), { username: ACCESS, password: SECRET });
    expect(calls(app).describe('s3', 's3', 'presign-get', { key: 'a.txt' }).risky).toBe('share');
    const out = await calls(app).execute('s3', 's3', 'presign-get', { key: 'a.txt', expires_seconds: 120 });
    const link = new URL((out.output as { url: string }).url);
    expect(fake.seen).toHaveLength(0);
    expect(link.pathname).toBe('/my-bucket/a.txt');
    expect(link.searchParams.get('X-Amz-Expires')).toBe('120');
    expect(link.searchParams.get('X-Amz-Credential')).toContain(`${ACCESS}/`);
    expect(link.toString()).not.toContain(SECRET);
    const capped = await calls(app).execute('s3', 's3', 'presign-get', { key: 'a.txt', expires_seconds: 99_999_999 });
    expect(new URL((capped.output as { url: string }).url).searchParams.get('X-Amz-Expires')).toBe('604800');
  });

  it('starts once for a new or replaced object (key and LastModified), including a single-object listing', async () => {
    const app = boot();
    await connect(app, 's3', 's3', 'aws_sigv4', settings(), { username: ACCESS, password: SECRET });
    const list = (...o: [string, string][]) => `<ListBucketResult>${o.map(([k, m]) => `<Contents><Key>${k}</Key><LastModified>${m}</LastModified></Contents>`).join('')}</ListBucketResult>`;
    let body = list(['a', 'm1']);
    fake.reply = () => ({ status: 200, type: 'application/xml', body });
    const delivered: string[] = [];
    const { catalog, store, config } = { ...app.services.serviceConnections, config: app.config };
    const poller = new Poller({ config, catalog, store, calls: calls(app), warn: () => {}, listening: async () => true, deliver: async (e) => { delivered.push(e.key); return 1; } });
    await poller.tick(true);
    body = list(['a', 'm2'], ['b', 'm1']);
    await poller.tick(true);
    await poller.tick(true);
    expect(delivered.sort()).toEqual(['a:m2', 'b:m1']);
  });

  it('keeps the secret out of an error the store sends back', async () => {
    const app = boot();
    await connect(app, 's3', 's3', 'aws_sigv4', settings(), { username: ACCESS, password: SECRET });
    fake.reply = () => ({ status: 403, type: 'application/xml', body: `<Error><Code>SignatureDoesNotMatch</Code><Message>key ${SECRET}</Message></Error>` });
    const out = await calls(app).execute('s3', 's3', 'list-objects', {});
    expect(out.ok).toBe(false);
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });
});

describe('importing a description over HTTP', () => {
  it('reads YAML, refuses an oversized body before parsing, and refuses an alias bomb and a custom tag', async () => {
    const app = makeApp({ ACC_VAULT_PASSPHRASE: 'service tests passphrase', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1,localhost', ACC_CONNECTION_SPEC_BYTES: '2000' });
    const yaml = 'openapi: 3.0.3\ninfo:\n  title: Tiny Yaml\nservers:\n  - url: https://tiny.test\npaths:\n  /x:\n    get:\n      operationId: getX\n';
    const ok = await app.json<{ service: { id: string } }>('/api/connections/import', { method: 'POST', body: { spec: yaml } });
    expect(ok.status).toBe(200);
    expect(ok.body.service.id).toBe('tiny-yaml');

    const big = await app.json('/api/connections/import', { method: 'POST', body: { spec: `${yaml}# ${'x'.repeat(3000)}` } });
    expect(big.status).toBe(413);

    const bomb = ['a: &a [x,x,x,x,x,x,x,x,x]', ...'bcdefghi'.split('').map((p, i) => `${p}: &${p} [${Array(9).fill(`*${'abcdefghi'[i]}`).join(',')}]`)].join('\n');
    expect((await app.json('/api/connections/import', { method: 'POST', body: { spec: bomb } })).status).toBe(400);
    expect((await app.json('/api/connections/import', { method: 'POST', body: { spec: 'openapi: !!js/function x' } })).status).toBe(400);
  });
});
