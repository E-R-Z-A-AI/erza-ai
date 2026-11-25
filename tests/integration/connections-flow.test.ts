import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ValidationIssue, WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { ConnectionProblem } from '../../server/src/features/connections/index.ts';
import { Poller } from '../../server/src/features/connections/poller.ts';
import { loopbackProject } from '../support/private-hosts.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { publishOk } from '../support/workflow-manifest.ts';

interface Seen { method: string; url: string; auth: string | undefined; key: string | undefined; body: string }
const provider = {
  server: null as unknown as http.Server, origin: '', seen: [] as Seen[], tokenForms: [] as URLSearchParams[], revoked: [] as string[],
  expiresIn: 3600, failRefresh: false, reject401Once: false, items: [] as { id: string; ts: string }[],
};

const ACCESS = ['AT-1', 'AT-2', 'AT-3'];
let issued = 0;

function handle(req: http.IncomingMessage, res: http.ServerResponse, body: string): void {
  const url = new URL(req.url ?? '/', provider.origin);
  const json = (status: number, v: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
  provider.seen.push({ method: req.method ?? '', url: url.pathname + url.search, auth: req.headers.authorization, key: req.headers['x-key'] as string | undefined, body });
  if (url.pathname === '/token') {
    const form = new URLSearchParams(body);
    provider.tokenForms.push(form);
    if (form.get('grant_type') === 'refresh_token') {
      if (provider.failRefresh) return json(400, { error: 'invalid_grant' });
      issued += 1;
      return json(200, { access_token: ACCESS[Math.min(issued, 2)], expires_in: 3600 });
    }
    if (form.get('code') !== 'good-code') return json(400, { error: 'bad_code' });
    issued = 0;
    return json(200, { access_token: 'AT-1', refresh_token: 'RT-1', expires_in: provider.expiresIn });
  }
  if (url.pathname === '/revoke') { provider.revoked.push(new URLSearchParams(body).get('token') ?? ''); return json(200, {}); }
  if (url.pathname === '/ping') {
    if (provider.reject401Once) { provider.reject401Once = false; return json(401, { error: 'expired' }); }
    return json(200, { ok: true, echo: req.headers.authorization ?? req.headers['x-key'], who: 'me' });
  }
  if (url.pathname === '/send') return json(200, { sent: JSON.parse(body || '{}').text });
  if (url.pathname === '/items') return json(200, { items: provider.items });
  return json(404, {});
}

const common = (id: string, auth: unknown, extra: Record<string, unknown> = {}) => ({
  id, name: id, category: 'custom', icon: 'plug', docs: provider.origin, baseUrl: provider.origin, auth,
  actions: [
    { id: 'ping', title: 'Ping', summary: 'Pings.', method: 'GET', path: '/ping', input: { type: 'object', properties: {} }, scopes: ['read'], output: { extract: { who: 'who', echo: 'echo' } } },
    { id: 'send', title: 'Send', summary: 'Sends.', method: 'POST', path: '/send', body: { text: '{text}' }, input: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, scopes: ['write'], risky: 'send' },
  ],
  triggers: [{ kind: 'polling', id: 'items', title: 'Items', summary: 'New items.', request: { path: '/items' }, itemsPath: 'items', idPath: 'id', cursor: { param: 'since', path: 'ts' } }],
  ...extra,
});

beforeAll(async () => {
  provider.server = http.createServer((req, res) => { const chunks: Buffer[] = []; req.on('data', (c: Buffer) => chunks.push(c)); req.on('end', () => handle(req, res, Buffer.concat(chunks).toString())); });
  provider.server.keepAliveTimeout = 120_000;
  await new Promise<void>((r) => provider.server.listen(0, '127.0.0.1', r));
  provider.origin = `http://127.0.0.1:${(provider.server.address() as AddressInfo).port}`;
});
afterAll(() => { provider.server.close(); });
beforeEach(() => { provider.seen = []; provider.tokenForms = []; provider.revoked = []; provider.expiresIn = 3600; provider.failRefresh = false; provider.reject401Once = false; provider.items = []; issued = 0; });

function appWith(): { app: TestApp; dir: string } {
  const dir = tempDir('conn-data');
  const services = path.join(dir, 'connections', 'services');
  fs.mkdirSync(services, { recursive: true });
  const defs = [
    common('fakeoauth', { kind: 'oauth2', authorizeUrl: `${provider.origin}/authorize`, tokenUrl: `${provider.origin}/token`, revokeUrl: `${provider.origin}/revoke`, pkce: true, scopeSeparator: ' ' }),
    common('fakekey', { kind: 'api_key', in: 'header', name: 'X-Key' }),
  ];
  for (const d of defs) fs.writeFileSync(path.join(services, `${d.id}.json`), JSON.stringify(d));
  return { app: makeApp({ ACC_VAULT_PASSPHRASE: 'connections test passphrase', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1,localhost' }, undefined, dir), dir };
}

const edge = (from: string, fromPort: string, to: string) => ({ from, fromPort, to, toPort: 'in' });
const flow = (middle: WorkflowDefinition['nodes'], entry: WorkflowDefinition['nodes'][number] = { id: 'start', type: 'trigger.manual', config: {} }): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { result: { schema: {}, reducer: 'last' } }, entry: entry.id,
  nodes: [entry, ...middle, { id: 'end', type: 'flow.end', config: {} }],
  edges: [edge(entry.id, 'next', middle[0].id), ...middle.flatMap((n, i) => [edge(n.id, 'next', middle[i + 1]?.id ?? 'end'), ...(n.type === 'service.action' ? [edge(n.id, 'rejected', 'end')] : [])])],
});
const step = (connection: string, service: string, action: string, input: Record<string, unknown> = {}) => ({ id: 'call', type: 'service.action', config: { connection, service, action, input, output: 'result' } });

async function create(app: TestApp, name: string, definition: WorkflowDefinition, publish = true): Promise<{ id: string; issues: ValidationIssue[] }> {
  const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name } })).body;
  const saved = await app.json<{ issues?: ValidationIssue[] }>(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition } });
  if (publish) { const pub = await publishOk(app, made.workflow.id); expect(pub.status, JSON.stringify([pub.body, saved.body])).toBe(200); }
  return { id: made.workflow.id, issues: saved.body.issues ?? [] };
}
const run = async (app: TestApp, wid: string) => (await app.json<{ runId: string }>(`/api/workflows/${wid}/runs`, { method: 'POST', body: { projectId: await loopbackProject(app) } })).body.runId;
type RunBody = { run: { status: string; failure: string | null; values: Record<string, unknown>; openInterrupts: { id: string }[] } };
const state = async (app: TestApp, rid: string) => (await app.json<RunBody>(`/api/workflow-runs/${rid}`)).body.run;
const settled = async (app: TestApp, rid: string, ...statuses: string[]) => { await waitFor(async () => statuses.includes((await state(app, rid)).status), 30_000); return state(app, rid); };
const everything = async (app: TestApp, rid: string) => JSON.stringify([await state(app, rid), (await app.json(`/api/workflow-runs/${rid}/events`)).body]);

async function connectOauth(app: TestApp, use: string[]): Promise<{ authorize: URL }> {
  expect((await app.json('/api/connections/apps/fakeoauth', { method: 'PUT', body: { clientId: 'cid', clientSecret: 'csecret-value' } })).status).toBe(200);
  const start = await app.json<{ url: string }>('/api/connections/sign-in', { method: 'POST', body: { service: 'fakeoauth', use } });
  expect(start.status).toBe(200);
  const authorize = new URL(start.body.url);
  const done = await app.request(`/oauth/connections/callback?state=${authorize.searchParams.get('state')}&code=good-code`, { token: null });
  expect(done.status).toBe(200);
  return { authorize };
}

describe('connecting an account with the owner\'s own OAuth app', () => {
  it('asks for the app first, sends the least scopes with PKCE, and keeps every token out of the connection list and the disk', async () => {
    const { app, dir } = appWith();
    const before = await app.json<{ error: string }>('/api/connections/sign-in', { method: 'POST', body: { service: 'fakeoauth' } });
    expect(before.status).toBe(409);

    const list = (await app.json<{ redirectUri: string; services: { id: string; appSet: boolean }[] }>('/api/connections')).body;
    expect(list.redirectUri).toBe('http://127.0.0.1:4599/oauth/connections/callback');
    const { authorize } = await connectOauth(app, ['ping']);
    expect(authorize.origin + authorize.pathname).toBe(`${provider.origin}/authorize`);
    expect(Object.fromEntries(authorize.searchParams)).toMatchObject({ client_id: 'cid', redirect_uri: list.redirectUri, scope: 'read', code_challenge_method: 'S256', response_type: 'code' });

    const exchange = provider.tokenForms[0];
    expect(createHash('sha256').update(exchange.get('code_verifier')!).digest('base64url')).toBe(authorize.searchParams.get('code_challenge'));
    expect(exchange.get('client_secret')).toBe('csecret-value');
    expect(exchange.get('redirect_uri')).toBe(list.redirectUri);

    const body = JSON.stringify((await app.json('/api/connections')).body);
    for (const secret of ['AT-1', 'RT-1', 'csecret-value']) expect(body).not.toContain(secret);
    expect(JSON.parse(body).connections[0]).toMatchObject({ id: 'fakeoauth', scopes: ['read'], tokenState: 'ok' });
    const onDisk = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
    for (const secret of ['AT-1', 'RT-1', 'csecret-value']) expect(onDisk).not.toContain(secret);

    const replay = await app.request(`/oauth/connections/callback?state=${authorize.searchParams.get('state')}&code=good-code`, { token: null });
    expect(replay.status).toBe(400);
    expect((await app.request('/oauth/connections/callback?state=nope&code=x', { token: null })).status).toBe(400);
  });

  it('refuses an action the connection was not granted the scope for', async () => {
    const { app } = appWith();
    await connectOauth(app, ['ping']);
    const calls = app.services.serviceConnections.calls;
    expect(() => calls.describe('fakeoauth', 'fakeoauth', 'send', { text: 'x' })).toThrow(/without the permission write/);
    expect(calls.describe('fakeoauth', 'fakeoauth', 'ping', {}).risky).toBeUndefined();
  });

  it('renews an expiring token, retries once on a 401, and asks to connect again when renewing fails', async () => {
    const { app } = appWith();
    provider.expiresIn = 30;
    await connectOauth(app, ['ping']);
    const calls = app.services.serviceConnections.calls;

    const first = await calls.execute('fakeoauth', 'fakeoauth', 'ping', {});
    expect(first.ok).toBe(true);
    expect(provider.tokenForms.at(-1)!.get('grant_type')).toBe('refresh_token');
    expect(provider.tokenForms.at(-1)!.get('refresh_token')).toBe('RT-1');
    expect(provider.seen.filter((s) => s.url === '/ping').at(-1)!.auth).toBe('Bearer AT-2');
    expect(first.output).toEqual({ who: 'me', echo: 'Bearer [hidden]' });

    provider.reject401Once = true;
    const second = await calls.execute('fakeoauth', 'fakeoauth', 'ping', {});
    expect(second.ok).toBe(true);
    expect(provider.seen.filter((s) => s.url === '/ping').at(-1)!.auth).toBe('Bearer AT-3');

    const store = app.services.serviceConnections.store;
    await store.setCredentials('fakeoauth', { access: 'AT-3', refresh: 'RT-1', expiresAt: Date.now() - 1_000 });
    provider.failRefresh = true;
    await expect(calls.execute('fakeoauth', 'fakeoauth', 'ping', {})).rejects.toBeInstanceOf(ConnectionProblem);
    const view = (await app.json<{ connections: { tokenState: string; reason: string }[] }>('/api/connections')).body.connections[0];
    expect(view.tokenState).toBe('reconnect');
    expect(view.reason).toMatch(/Connect it again/);
    expect(calls.problem('fakeoauth', 'fakeoauth', 'ping')).toMatch(/Open Apps/);
  });

  it('revokes at the provider and forgets everything on disconnect', async () => {
    const { app } = appWith();
    await connectOauth(app, ['ping']);
    expect((await app.json('/api/connections/fakeoauth', { method: 'DELETE' })).status).toBe(200);
    expect(provider.revoked).toEqual(['RT-1']);
    expect((await app.json<{ connections: unknown[] }>('/api/connections')).body.connections).toEqual([]);
    expect(await app.services.serviceConnections.store.credentials('fakeoauth')).toEqual({});
  });
});

describe('a service action in a workflow', () => {
  it('runs through an API-key connection, and the key is in no definition, event, state or output', async () => {
    const { app } = appWith();
    const KEY = 'KEY-abcdef-123456';
    const made = await app.json<{ connection: { id: string } }>('/api/connections', { method: 'POST', body: { service: 'fakekey', credentials: { key: KEY } } });
    expect(made.status).toBe(201);
    expect(JSON.stringify((await app.json('/api/connections')).body)).not.toContain(KEY);

    const { id, issues } = await create(app, 'Keyed', flow([step(made.body.connection.id, 'fakekey', 'ping')]));
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    const rid = await run(app, id);
    const done = await settled(app, rid, 'finished', 'failed');
    expect(done.failure ?? '').toBe('');
    expect(done.values.result).toEqual({ who: 'me', echo: '[hidden]' });
    expect(provider.seen.find((s) => s.url === '/ping')!.key).toBe(KEY);
    expect(await everything(app, rid)).not.toContain(KEY);
    expect(JSON.stringify((await app.json(`/api/workflows/${id}`)).body)).not.toContain(KEY);
  });

  it('refuses to save-and-publish a step whose connection is missing or needs connecting again, with a Connect message', async () => {
    const { app } = appWith();
    const missing = await create(app, 'Missing', flow([step('', 'fakekey', 'ping')]), false);
    expect(missing.issues.map((i) => i.message).join(' ')).toMatch(/connection fakekey/);
    const gone = await create(app, 'Gone', flow([step('fakekey-9', 'fakekey', 'ping')]), false);
    expect(gone.issues.map((i) => i.message).join(' ')).toMatch(/Open Apps and connect/);
    const placeholder = await create(app, 'Placeholder', flow([step('{{connection:Fake}}', 'fakekey', 'ping')]), false);
    expect(placeholder.issues.map((i) => i.message).join(' ')).toMatch(/needs: connection Fake/);
  });

  it('asks before an action that sends, calls nothing until approved, and never when rejected', async () => {
    const { app } = appWith();
    await connectOauth(app, ['ping', 'send']);
    const input = { text: 'hello' };
    const { id } = await create(app, 'Sender', flow([step('fakeoauth', 'fakeoauth', 'send', input)]));

    const rid = await run(app, id);
    const waiting = await settled(app, rid, 'waiting', 'failed', 'finished');
    expect(waiting.status).toBe('waiting');
    expect(provider.seen.some((s) => s.url === '/send')).toBe(false);
    const approve = await app.json(`/api/workflow-runs/${rid}/interrupts/${waiting.openInterrupts[0].id}`, { method: 'POST', body: { decision: 'approve' } });
    expect(approve.status).toBe(200);
    const done = await settled(app, rid, 'finished', 'failed');
    expect(done.status, done.failure ?? '').toBe('finished');
    expect(done.values.result).toEqual({ sent: 'hello' });
    const sends = provider.seen.filter((s) => s.url === '/send');
    expect(sends).toHaveLength(1);
    expect(sends[0].auth).toMatch(/^Bearer AT-/);
    expect(await everything(app, rid)).not.toMatch(/AT-1|RT-1|csecret-value/);

    const second = await run(app, id);
    const asked = await settled(app, second, 'waiting');
    await app.json(`/api/workflow-runs/${second}/interrupts/${asked.openInterrupts[0].id}`, { method: 'POST', body: { decision: 'reject' } });
    await settled(app, second, 'finished', 'failed');
    expect(provider.seen.filter((s) => s.url === '/send')).toHaveLength(1);
  });

  it('is stopped by a policy that denies the network', async () => {
    const { app } = appWith();
    await app.json('/api/connections', { method: 'POST', body: { service: 'fakekey', credentials: { key: 'KEY-policy-0001' } } });
    const { id } = await create(app, 'Offline', flow([step('fakekey', 'fakekey', 'ping')]));
    await app.services.policies.put('scope', 'personal:owner', { deniedTiers: ['network'] }, { id: 'owner', kind: 'person', instance: 'local' });
    const rid = await run(app, id);
    const done = await settled(app, rid, 'failed', 'finished');
    expect(done.status).toBe('failed');
    expect(done.failure).toMatch(/denies the network/);
    expect(provider.seen.some((s) => s.url === '/ping')).toBe(false);
  });
});

describe('a service event that starts a workflow', () => {
  const GITHUB_SECRET = 'whsec-github-0001';
  const SLACK_SECRET = 'slack-signing-0001';

  async function seed(app: TestApp, id: 'github' | 'slack', secret: string): Promise<void> {
    const store = app.services.serviceConnections.store;
    store.save({ id, service: id, name: id, auth: 'oauth2', settings: {}, scopes: [], createdAt: new Date().toISOString(), reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: true });
    await store.setCredentials(id, { access: 'AT-x', signingSecret: secret });
  }
  const listen = (connection: string, service: string, trigger: string) => flow([{ id: 'mark', type: 'data.set', config: { key: 'result', value: { lang: 'cel', src: 'inputs.body' } } }], { id: 'start', type: 'trigger.service', config: { connection, service, trigger } });
  const runsOf = async (app: TestApp, wid: string) => (await app.json<{ runs: { id: string; trigger: string }[] }>(`/api/workflows/${wid}/runs`)).body.runs;

  it('verifies a GitHub delivery, starts the listening workflow once per delivery id, and refuses a bad signature', async () => {
    const { app } = appWith();
    await seed(app, 'github', GITHUB_SECRET);
    const { id } = await create(app, 'On issue', listen('github', 'github', 'issue-event'));
    const send = (body: string, over: Record<string, string> = {}, secret = GITHUB_SECRET) => app.request('/hooks/services/github', {
      method: 'POST', token: null, body, headers: { 'x-github-event': 'issues', 'x-github-delivery': 'del-1', 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`, ...over },
    });
    const body = JSON.stringify({ action: 'opened', issue: { number: 7 } });

    expect((await send(body, {}, 'wrong-secret')).status).toBe(401);
    expect((await send(body, { 'x-hub-signature-256': 'sha256=00' })).status).toBe(401);
    expect(await runsOf(app, id)).toHaveLength(0);

    const ok = await send(body);
    expect(ok.status).toBe(202);
    expect(((await ok.json()) as { started: number }).started).toBe(1);
    await send(body);
    await waitFor(async () => (await runsOf(app, id)).length === 1, 10_000);
    expect(await runsOf(app, id)).toHaveLength(1);
    const rid = (await runsOf(app, id))[0].id;
    const done = await settled(app, rid, 'finished', 'failed');
    expect(done.values.result).toEqual({ action: 'opened', issue: { number: 7 } });

    const other = await send(body, { 'x-github-event': 'push', 'x-github-delivery': 'del-2' });
    expect(((await other.json()) as { started: number }).started).toBe(0);
    expect((await app.request('/hooks/services/nothing', { method: 'POST', token: null, body: '{}' })).status).toBe(404);
  });

  it('answers the Slack challenge, checks the signature with its timestamp and refuses a stale one', async () => {
    const { app } = appWith();
    await seed(app, 'slack', SLACK_SECRET);
    await create(app, 'On message', listen('slack', 'slack', 'message-posted'));
    const post = (body: string, ts: number, secret = SLACK_SECRET) => app.request('/hooks/services/slack', {
      method: 'POST', token: null, body,
      headers: { 'x-slack-request-timestamp': String(ts), 'x-slack-signature': `v0=${createHmac('sha256', secret).update(`v0:${ts}:${body}`).digest('hex')}` },
    });
    const now = Math.floor(Date.now() / 1000);
    const challenge = await post(JSON.stringify({ type: 'url_verification', challenge: 'abc123' }), now);
    expect(challenge.status).toBe(200);
    expect(await challenge.text()).toBe('abc123');

    const event = JSON.stringify({ type: 'event_callback', event_id: 'Ev1', event: { type: 'message', text: 'hi' } });
    expect((await post(event, now, 'wrong')).status).toBe(401);
    expect((await post(event, now - 3_600)).status).toBe(401);
    const ok = await post(event, now);
    expect(ok.status).toBe(202);
    expect(((await ok.json()) as { started: number }).started).toBe(1);
  });

  it('checks a service on an interval: the first check only notes what exists, a new item starts one run, and a restart never repeats it', async () => {
    const { app } = appWith();
    await app.json('/api/connections', { method: 'POST', body: { service: 'fakekey', credentials: { key: 'KEY-poll-000001' } } });
    const { id } = await create(app, 'On item', listen('fakekey', 'fakekey', 'items'));
    const { poller, store, catalog, calls, config } = { ...app.services.serviceConnections, config: app.config };
    const delivered: string[] = [];
    const again = () => new Poller({
      config, catalog, store, calls, warn: () => {}, listening: async () => true,
      deliver: async (e) => { delivered.push(e.key); return app.services.workflowRuns.triggers.services.deliver(e); },
    });

    provider.items = [{ id: 'a', ts: '1' }];
    expect(await poller.tick(true)).toBe(0);
    expect(await poller.tick(true)).toBe(0);

    provider.items = [{ id: 'b', ts: '2' }, { id: 'a', ts: '1' }];
    expect(await poller.tick(true)).toBe(1);
    expect(provider.seen.filter((s) => s.url.startsWith('/items')).at(-1)!.url).toContain('since=1');
    await waitFor(async () => (await runsOf(app, id)).length === 1, 10_000);
    const done = await settled(app, (await runsOf(app, id))[0].id, 'finished', 'failed');
    expect(done.values.result).toEqual({ id: 'b', ts: '2' });

    expect(await poller.tick(true)).toBe(0);
    expect(await again().tick(true)).toBe(0);
    expect(delivered).toEqual([]);
    provider.items = [{ id: 'c', ts: '3' }, ...provider.items];
    expect(await again().tick(true)).toBe(1);
    expect(delivered).toEqual(['c']);
    expect(provider.seen.filter((s) => s.url.startsWith('/items')).length).toBeGreaterThan(3);
  });

  it('does not check a service nobody is listening to', async () => {
    const { app } = appWith();
    await app.json('/api/connections', { method: 'POST', body: { service: 'fakekey', credentials: { key: 'KEY-poll-000002' } } });
    expect(await app.services.serviceConnections.poller.tick(true)).toBe(0);
    expect(provider.seen.filter((s) => s.url.startsWith('/items'))).toHaveLength(0);
  });
});

describe('importing a service from an OpenAPI description', () => {
  it('previews a generated service from a pasted spec, saves it on request and offers its actions in the palette', async () => {
    const { app } = appWith();
    const spec = { openapi: '3.0.0', info: { title: 'Mini Shop' }, servers: [{ url: provider.origin }], security: [{ k: [] }], components: { securitySchemes: { k: { type: 'apiKey', in: 'header', name: 'X-Key' } } }, paths: { '/ping': { get: { operationId: 'ping', summary: 'Ping' } } } };
    const preview = await app.json<{ service: { id: string; actions: { id: string }[] }; notes: string[] }>('/api/connections/import', { method: 'POST', body: { spec: JSON.stringify(spec) } });
    expect(preview.status).toBe(200);
    expect(preview.body.service).toMatchObject({ id: 'mini-shop', actions: [{ id: 'ping' }] });
    expect((await app.json('/api/connections/import', { method: 'POST', body: { spec: 'openapi: 3.0.0' } })).status).toBe(400);
    expect((await app.json('/api/connections/import', { method: 'POST', body: { spec: JSON.stringify({ swagger: '2.0' }) } })).status).toBe(400);

    expect((await app.json('/api/connections/services', { method: 'POST', body: { service: preview.body.service } })).status).toBe(201);
    const tools = (await app.json<{ presets: { id: string; type: string; connect?: { connected: boolean } }[] }>('/api/workflow-tools')).body.presets;
    expect(tools.find((p) => p.id === 'mini-shop.ping')).toMatchObject({ type: 'service.action', connect: { connected: false } });
    expect(tools.some((p) => p.id === 'gmail.send-email' && p.type === 'service.action')).toBe(true);
    expect(tools.some((p) => p.id === 'slack.post-message' && p.type === 'service.action')).toBe(true);
    expect(tools.some((p) => p.id === 'slack.incoming-webhook' && p.type === 'http.request')).toBe(true);
    expect(tools.some((p) => p.id === 'github.trigger.issue-event' && p.type === 'trigger.service')).toBe(true);
    expect((await app.json('/api/connections/services/mini-shop', { method: 'DELETE' })).status).toBe(200);
  });
});
