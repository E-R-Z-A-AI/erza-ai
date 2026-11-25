import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Hono } from 'hono';
import { HttpError } from '../../server/src/shared/http.ts';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Poller } from '../../server/src/features/connections/poller.ts';
import { serviceHookRoutes, type Delivery } from '../../server/src/features/connections/index.ts';
import { makeApp, type TestApp } from '../support/app.ts';

interface Seen { host: string; method: string; path: string; headers: http.IncomingHttpHeaders; body: string }
const fake = { server: null as unknown as http.Server, origin: '', seen: [] as Seen[], reply: (_: Seen): { status?: number; body: unknown } => ({ body: {} }) };
const realFetch = globalThis.fetch;
const TELEGRAM = new URL(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../server/src/features/connections/services/telegram.json'), 'utf8')).baseUrl).host;

beforeAll(async () => {
  fake.server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const [, host, ...rest] = (req.url ?? '').split('/');
      const seen: Seen = { host, method: req.method ?? '', path: `/${rest.join('/')}`, headers: req.headers, body: Buffer.concat(chunks).toString() };
      fake.seen.push(seen);
      const out = fake.reply(seen);
      if (out.status === -1) { req.socket.destroy(); return; }
      res.writeHead(out.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', r));
  fake.origin = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    return realFetch(`${fake.origin}/${u.host}${u.pathname}${u.search}`, init);
  }) as typeof fetch;
});
afterAll(() => { globalThis.fetch = realFetch; fake.server.close(); });
beforeEach(() => { fake.seen = []; fake.reply = () => ({ body: {} }); });

const app = (): TestApp => makeApp({ ACC_VAULT_PASSPHRASE: 'chat and work services passphrase' }, undefined, undefined, {}, (input, init) => globalThis.fetch(input, init));
async function connect(a: TestApp, service: string, credentials: Record<string, string>, settings: Record<string, string> = {}, signingSecret?: string, verifyToken?: string): Promise<string> {
  const made = await a.json<{ connection: { id: string } }>('/api/connections', { method: 'POST', body: { service, credentials, settings, ...(signingSecret ? { signingSecret } : {}), ...(verifyToken ? { verifyToken } : {}) } });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return made.body.connection.id;
}
const last = () => fake.seen.at(-1)!;
const SID = `AC${'a1'.repeat(16)}`;

describe('actions through the connection framework', () => {
  const cases: { service: string; creds: Record<string, string>; settings?: Record<string, string>; action: string; input: Record<string, unknown>; host: string; method: string; path: string; check: (s: Seen) => void; secrets: string[]; reply?: unknown; output?: unknown }[] = [
    { service: 'discord', creds: { key: 'DISC-TOKEN-0001' }, action: 'send-message', input: { channel_id: '55', content: 'hi' }, host: 'discord.com', method: 'POST', path: '/api/v10/channels/55/messages', secrets: ['DISC-TOKEN-0001'], reply: { id: '9', channel_id: '55' }, output: { id: '9', channel_id: '55' },
      check: (s) => { expect(s.headers.authorization).toBe('Bot DISC-TOKEN-0001'); expect(s.headers['user-agent']).toMatch(/^DiscordBot/); expect(JSON.parse(s.body)).toEqual({ content: 'hi' }); } },
    { service: 'discord-webhook', creds: { key: 'HOOK-TOKEN-abc_123' }, settings: { webhook_id: '123456789012345678' }, action: 'send-message', input: { content: 'yo' }, host: 'discord.com', method: 'POST', path: '/api/webhooks/123456789012345678/HOOK-TOKEN-abc_123', secrets: ['HOOK-TOKEN-abc_123'],
      check: (s) => { expect(s.headers.authorization).toBeUndefined(); expect(JSON.parse(s.body)).toEqual({ content: 'yo' }); } },
    { service: 'telegram', creds: { key: '123456:ABC-DEF_ghi' }, action: 'send-message', input: { chat_id: '42', text: 'hi' }, host: TELEGRAM, method: 'POST', path: '/bot123456:ABC-DEF_ghi/sendMessage', secrets: ['123456:ABC-DEF_ghi'], reply: { ok: true, result: { message_id: 7, chat: { id: 42 } } }, output: { message_id: 7, chat_id: 42 },
      check: (s) => expect(JSON.parse(s.body)).toEqual({ chat_id: '42', text: 'hi' }) },
    { service: 'whatsapp', creds: { token: 'WA-TOKEN-0001' }, settings: { phone_number_id: '106540352242922' }, action: 'send-text', input: { to: '+15551230000', text: 'hello' }, host: 'graph.facebook.com', method: 'POST', path: '/v27.0/106540352242922/messages', secrets: ['WA-TOKEN-0001'], reply: { messages: [{ id: 'wamid.1' }] }, output: { id: 'wamid.1' },
      check: (s) => { expect(s.headers.authorization).toBe('Bearer WA-TOKEN-0001'); expect(JSON.parse(s.body)).toEqual({ messaging_product: 'whatsapp', recipient_type: 'individual', to: '+15551230000', type: 'text', text: { body: 'hello' } }); } },
    { service: 'twilio', creds: { username: SID, password: 'TWILIO-AUTH-0001' }, settings: { account_sid: SID }, action: 'send-sms', input: { to: '+15551230000', from: '+15557654321', body: 'Hi there' }, host: 'api.twilio.com', method: 'POST', path: `/2010-04-01/Accounts/${SID}/Messages.json`, secrets: ['TWILIO-AUTH-0001'], reply: { sid: 'SM1', status: 'queued' }, output: { sid: 'SM1', status: 'queued' },
      check: (s) => { expect(s.headers.authorization).toBe(`Basic ${Buffer.from(`${SID}:TWILIO-AUTH-0001`).toString('base64')}`); expect(s.headers['content-type']).toBe('application/x-www-form-urlencoded'); expect(Object.fromEntries(new URLSearchParams(s.body))).toEqual({ To: '+15551230000', From: '+15557654321', Body: 'Hi there' }); } },
    { service: 'gitlab', creds: { key: 'glpat-SECRET-0001' }, settings: { host: 'gitlab.example.test' }, action: 'create-issue', input: { project: 'grp/proj', title: 'T', labels: 'a,b' }, host: 'gitlab.example.test', method: 'POST', path: '/api/v4/projects/grp%2Fproj/issues', secrets: ['glpat-SECRET-0001'], reply: { iid: 3, web_url: 'u' }, output: { iid: 3, url: 'u' },
      check: (s) => { expect(s.headers['private-token']).toBe('glpat-SECRET-0001'); expect(JSON.parse(s.body)).toEqual({ title: 'T', labels: 'a,b' }); } },
    { service: 'jira', creds: { username: 'me@example.test', password: 'JIRA-TOKEN-0001' }, settings: { domain: 'acme' }, action: 'transition-issue', input: { issue: 'ABC-1', transition_id: '31' }, host: 'acme.atlassian.net', method: 'POST', path: '/rest/api/3/issue/ABC-1/transitions', secrets: ['JIRA-TOKEN-0001'],
      check: (s) => expect(JSON.parse(s.body)).toEqual({ transition: { id: '31' } }) },
    { service: 'linear', creds: { key: 'lin_api_SECRET0001' }, action: 'create-issue', input: { team_id: 't1', title: 'Bug' }, host: 'api.linear.app', method: 'POST', path: '/graphql', secrets: ['lin_api_SECRET0001'], reply: { data: { issueCreate: { issue: { id: 'i1', identifier: 'ENG-1', url: 'u' } } } }, output: { id: 'i1', identifier: 'ENG-1', url: 'u' },
      check: (s) => { const b = JSON.parse(s.body); expect(s.headers.authorization).toBe('lin_api_SECRET0001'); expect(b.query).toMatch(/issueCreate/); expect(b.variables).toEqual({ teamId: 't1', title: 'Bug' }); } },
    { service: 'notion', creds: { token: 'secret_NOTION-0001' }, action: 'create-page', input: { database_id: 'd'.repeat(32), properties: { Name: { title: [] } } }, host: 'api.notion.com', method: 'POST', path: '/v1/pages', secrets: ['secret_NOTION-0001'], reply: { id: 'p1', url: 'u' }, output: { id: 'p1', url: 'u' },
      check: (s) => { expect(s.headers['notion-version']).toBe('2022-06-28'); expect(JSON.parse(s.body)).toEqual({ parent: { database_id: 'd'.repeat(32) }, properties: { Name: { title: [] } } }); } },
    { service: 'trello', creds: { username: 'TRELLO-KEY-0001', password: 'TRELLO-TOKEN-0001' }, action: 'create-card', input: { list_id: 'l1', name: 'Card' }, host: 'api.trello.com', method: 'POST', path: '/1/cards', secrets: ['TRELLO-KEY-0001', 'TRELLO-TOKEN-0001'], reply: { id: 'c1', url: 'u' }, output: { id: 'c1', url: 'u' },
      check: (s) => { expect(s.headers.authorization).toBeUndefined(); expect(JSON.parse(s.body)).toEqual({ idList: 'l1', name: 'Card' }); } },
    { service: 'asana', creds: { token: 'ASANA-PAT-0001' }, action: 'create-task', input: { name: 'Do', project: '12' }, host: 'app.asana.com', method: 'POST', path: '/api/1.0/tasks', secrets: ['ASANA-PAT-0001'], reply: { data: { gid: '5', permalink_url: 'u' } }, output: { gid: '5', url: 'u' },
      check: (s) => expect(JSON.parse(s.body)).toEqual({ data: { name: 'Do', projects: ['12'] } }) },
    { service: 'clickup', creds: { key: 'pk_CLICKUP_0001' }, action: 'add-comment', input: { task_id: 'abc', text: 'ok' }, host: 'api.clickup.com', method: 'POST', path: '/api/v2/task/abc/comment', secrets: ['pk_CLICKUP_0001'], reply: { id: 77 }, output: { id: 77 },
      check: (s) => { expect(s.headers.authorization).toBe('pk_CLICKUP_0001'); expect(JSON.parse(s.body)).toEqual({ comment_text: 'ok', notify_all: false }); } },
    { service: 'airtable', creds: { token: 'pat.AIRTABLE.0001' }, action: 'update-record', input: { base: 'appAAAAAAAAAAAA', table: 'My Table', record_id: 'rec1', fields: { A: 1 } }, host: 'api.airtable.com', method: 'PATCH', path: '/v0/appAAAAAAAAAAAA/My%20Table/rec1', secrets: ['pat.AIRTABLE.0001'], reply: { id: 'rec1', fields: { A: 1 } }, output: { id: 'rec1', fields: { A: 1 } },
      check: (s) => expect(JSON.parse(s.body)).toEqual({ fields: { A: 1 } }) },
  ];

  for (const c of cases) {
    it(`${c.service} ${c.action}: right request, right output, and its credentials never come back`, async () => {
      const a = app();
      const id = await connect(a, c.service, c.creds, c.settings);
      fake.reply = () => ({ body: c.reply ?? {} });
      const res = await a.services.serviceConnections.calls.execute(id, c.service, c.action, c.input);
      expect(res.failure).toBeNull();
      const s = last();
      expect([s.host, s.method]).toEqual([c.host, c.method]);
      expect(s.path.split('?')[0]).toBe(c.path);
      c.check(s);
      if (c.output !== undefined) expect(res.output).toEqual(c.output);
      if (c.service === 'trello') expect(new URL(`http://x${s.path}`).searchParams.get('key')).toBe('TRELLO-KEY-0001');

      fake.reply = (r) => ({ status: 401, body: { error: 'denied', echoUrl: r.path, echoAuth: r.headers.authorization, echoHeaders: r.headers } });
      const bad = await a.services.serviceConnections.calls.execute(id, c.service, c.action, c.input);
      expect(bad.ok).toBe(false);
      const everything = JSON.stringify([bad.failure, bad.body, bad.output]);
      for (const secret of c.secrets) { expect(everything).not.toContain(secret); expect(everything).not.toContain(encodeURIComponent(secret)); }
      const listed = JSON.stringify((await a.json('/api/connections')).body);
      for (const secret of c.secrets) expect(listed).not.toContain(secret);
    });
  }

  it('shows no secret in the message when the service cannot be reached', async () => {
    const a = app();
    const id = await connect(a, 'telegram', { key: '777000:UNREACHABLE-TOKEN' });
    fake.reply = () => ({ status: -1, body: {} });
    const err = await a.services.serviceConnections.calls.execute(id, 'telegram', 'send-message', { chat_id: '1', text: 'x' }).then(() => null, (e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).not.toMatch(/UNREACHABLE-TOKEN|777000/);
  });

  it('a GraphQL error answered with 200 is a failure with the service message', async () => {
    const a = app();
    const id = await connect(a, 'linear', { key: 'lin_api_SECRET0002' });
    fake.reply = () => ({ body: { errors: [{ message: 'Team not found' }] } });
    const res = await a.services.serviceConnections.calls.execute(id, 'linear', 'create-issue', { team_id: 'x', title: 'y' });
    expect(res.ok).toBe(false);
    expect(res.failure).toMatch(/Team not found/);
  });

  it('asks before every sending action of the new chat services', async () => {
    const a = app();
    const calls = a.services.serviceConnections.calls;
    const id = await connect(a, 'twilio', { username: SID, password: 'TWILIO-AUTH-0002' }, { account_sid: SID });
    expect(calls.describe(id, 'twilio', 'send-sms', { to: '+1', body: 'x' }).risky).toBe('send');
    const wa = await connect(a, 'whatsapp', { token: 'WA-TOKEN-0002' }, { phone_number_id: '106540352242922' });
    expect(calls.describe(wa, 'whatsapp', 'send-template', { to: '+1', template: 't', language: 'en_US' }).risky).toBe('send');
    expect(calls.describe(wa, 'whatsapp', 'send-text', { to: '+1', text: 'x' }).risky).toBe('send');
  });
});

describe('deliveries from the services', () => {
  function hooks(a: TestApp) {
    const got: Delivery[] = [];
    const { catalog, store } = a.services.serviceConnections;
    const routes = new Hono();
    routes.onError((e) => new Response(null, { status: e instanceof HttpError ? e.status : 500 }));
    routes.route('/', serviceHookRoutes({ config: a.config, catalog, store, deliver: async (d) => { got.push(d); return 1; } }));
    return { got, post: (id: string, body: string, headers: Record<string, string>) => Promise.resolve(routes.request(`/hooks/services/${id}`, { method: 'POST', headers, body })), get: (id: string, qs = '', method = 'GET') => Promise.resolve(routes.request(`/hooks/services/${id}${qs}`, { method })) };
  }
  const hex = (alg: string, secret: string, data: string) => createHmac(alg, secret).update(data).digest('hex');
  const b64 = (alg: string, secret: string, data: string) => createHmac(alg, secret).update(data).digest('base64');

  it('WhatsApp: answers the verify-token handshake, checks X-Hub-Signature-256 and ignores status updates', async () => {
    const a = app();
    await connect(a, 'whatsapp', { token: 'WA-TOKEN-0003' }, { phone_number_id: '106540352242922' }, 'APP-SECRET-0001', 'my-verify-token');
    const view = JSON.stringify((await a.json('/api/connections')).body);
    expect(view).not.toContain('my-verify-token');
    expect(JSON.parse(view).connections[0]).toMatchObject({ hasVerifyToken: true });
    expect(fs.readFileSync(path.join(a.config.dataDir, 'connections.json'), 'utf8')).not.toContain('my-verify-token');
    const h = hooks(a);
    const ok = await h.get('whatsapp', '?hub.mode=subscribe&hub.verify_token=my-verify-token&hub.challenge=1158201444');
    expect([ok.status, await ok.text()]).toEqual([200, '1158201444']);
    expect((await h.get('whatsapp', '?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1')).status).toBe(403);
    expect((await h.get('whatsapp')).status).toBe(404);
    expect((await a.json('/api/connections/whatsapp/verify-token', { method: 'PUT', body: { value: 'renewed-token-9' } })).status).toBe(200);
    expect((await h.get('whatsapp', '?hub.mode=subscribe&hub.verify_token=my-verify-token&hub.challenge=1')).status).toBe(403);
    expect((await h.get('whatsapp', '?hub.mode=subscribe&hub.verify_token=renewed-token-9&hub.challenge=2')).status).toBe(200);

    const message = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { messages: [{ id: 'wamid.A', text: { body: 'hi' } }] } }] }] });
    const status = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.B' }] } }] }] });
    const sign = (b: string, secret = 'APP-SECRET-0001') => ({ 'x-hub-signature-256': `sha256=${hex('sha256', secret, b)}` });
    expect((await h.post('whatsapp', message, sign(message, 'wrong'))).status).toBe(401);
    expect((await h.post('whatsapp', message, sign(message))).status).toBe(202);
    expect((await h.post('whatsapp', status, sign(status))).status).toBe(202);
    expect(h.got.map((d) => d.key)).toEqual(['wamid.A']);
  });

  it('Twilio: checks X-Twilio-Signature over the called address and the sorted form fields', async () => {
    const a = app();
    await connect(a, 'twilio', { username: SID, password: 'TWILIO-AUTH-0003' }, { account_sid: SID }, 'TWILIO-AUTH-0003');
    const h = hooks(a);
    const form = new URLSearchParams({ MessageSid: 'SM100', SmsStatus: 'received', From: '+15551230000', To: '+15557654321', Body: 'Hello' });
    const body = form.toString();
    const url = 'https://erza.example.test/hooks/services/twilio';
    const signed = [...form].sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => k + v).join('');
    const headers = (sig: string) => ({ 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'erza.example.test', 'x-twilio-signature': sig });
    expect((await h.post('twilio', body, headers(b64('sha1', 'TWILIO-AUTH-0003', url + signed)))).status).toBe(202);
    expect((await h.post('twilio', body, headers(b64('sha1', 'wrong', url + signed)))).status).toBe(401);
    expect((await h.post('twilio', body, headers(b64('sha1', 'TWILIO-AUTH-0003', `${url}/x${signed}`)))).status).toBe(401);
    expect(h.got).toHaveLength(1);
    expect(h.got[0]).toMatchObject({ trigger: 'sms-received', key: 'SM100', payload: { Body: 'Hello', From: '+15551230000' } });
  });

  it('Linear, ClickUp, Jira and Trello: each scheme accepts the right signature and refuses a wrong one', async () => {
    const a = app();
    await connect(a, 'linear', { key: 'lin_api_X00000001' }, {}, 'LINEAR-SECRET');
    await connect(a, 'clickup', { key: 'pk_X00000001' }, {}, 'CLICKUP-SECRET');
    await connect(a, 'jira', { username: 'u@example.test', password: 'JIRA-X0001' }, { domain: 'acme' }, 'JIRA-SECRET');
    await connect(a, 'trello', { username: 'TK-0001', password: 'TT-0001' }, {}, 'TRELLO-SECRET');
    const h = hooks(a);

    const lin = JSON.stringify({ action: 'create', type: 'Issue', data: { id: 'i1' }, webhookTimestamp: Date.now() });
    expect((await h.post('linear', lin, { 'linear-event': 'Issue', 'linear-delivery': 'L1', 'linear-signature': hex('sha256', 'LINEAR-SECRET', lin) })).status).toBe(202);
    expect((await h.post('linear', lin, { 'linear-event': 'Issue', 'linear-delivery': 'L2', 'linear-signature': hex('sha256', 'nope', lin) })).status).toBe(401);

    const cu = JSON.stringify({ event: 'taskCreated', task_id: 't1', history_items: [{ id: 'H1' }] });
    expect((await h.post('clickup', cu, { 'x-signature': hex('sha256', 'CLICKUP-SECRET', cu) })).status).toBe(202);
    expect((await h.post('clickup', cu, { 'x-signature': hex('sha256', 'nope', cu) })).status).toBe(401);

    const ji = JSON.stringify({ webhookEvent: 'jira:issue_created', issue: { key: 'A-1' } });
    expect((await h.post('jira', ji, { 'x-atlassian-webhook-identifier': 'J1', 'x-hub-signature': `sha256=${hex('sha256', 'JIRA-SECRET', ji)}` })).status).toBe(202);
    expect((await h.post('jira', ji, { 'x-atlassian-webhook-identifier': 'J2', 'x-hub-signature': 'sha256=00' })).status).toBe(401);

    const tr = JSON.stringify({ action: { id: 'A1', type: 'createCard' }, model: {} });
    const cb = 'https://erza.example.test/hooks/services/trello';
    const trHeaders = (sig: string) => ({ 'x-forwarded-proto': 'https', 'x-forwarded-host': 'erza.example.test', 'x-trello-webhook': sig });
    expect((await h.post('trello', tr, trHeaders(b64('sha1', 'TRELLO-SECRET', tr + cb)))).status).toBe(202);
    expect((await h.post('trello', tr, trHeaders(b64('sha1', 'TRELLO-SECRET', tr)))).status).toBe(401);
    expect((await h.get('trello', '', 'HEAD')).status).toBe(200);

    expect(h.got.map((d) => `${d.service}:${d.trigger}:${d.key}`)).toEqual(['linear:issue-event:L1', 'clickup:task-created:H1', 'jira:issue-created:J1', 'trello:card-created:A1']);
  });

  it('GitLab: compares the secret token and starts nothing for another event', async () => {
    const a = app();
    await connect(a, 'gitlab', { key: 'glpat-X00000001' }, { host: 'gitlab.example.test' }, 'GITLAB-SECRET');
    const h = hooks(a);
    const body = JSON.stringify({ object_kind: 'issue' });
    const hd = (token: string, event = 'Issue Hook') => ({ 'x-gitlab-token': token, 'x-gitlab-event': event, 'x-gitlab-event-uuid': 'U1' });
    expect((await h.post('gitlab', body, hd('wrong'))).status).toBe(401);
    expect((await h.post('gitlab', body, {})).status).toBe(401);
    expect((await h.post('gitlab', body, hd('GITLAB-SECRET'))).status).toBe(202);
    await h.post('gitlab', body, hd('GITLAB-SECRET', 'Note Hook'));
    expect(h.got.map((d) => d.trigger)).toEqual(['issue-event']);
  });
});

describe('polling triggers', () => {
  function poller(a: TestApp, delivered: Delivery[]): Poller {
    const { catalog, store, calls } = a.services.serviceConnections;
    return new Poller({ config: a.config, catalog, store, calls, warn: (l) => { throw new Error(l); }, listening: async () => true, deliver: async (d) => { delivered.push(d); return 1; } });
  }
  const polls = (host: string) => fake.seen.filter((s) => s.host === host);

  it('Telegram: the first check notes what is there, then offset moves forward and each update starts one run in order', async () => {
    const a = app();
    await connect(a, 'telegram', { key: '123456:POLL-TOKEN' });
    const got: Delivery[] = [];
    const p = poller(a, got);
    fake.reply = () => ({ body: { ok: true, result: [{ update_id: 10, message: { text: 'old' } }] } });
    expect(await p.tick(true)).toBe(0);
    expect(polls(TELEGRAM)[0].path).toBe('/bot123456:POLL-TOKEN/getUpdates?limit=100&timeout=0');

    fake.reply = () => ({ body: { ok: true, result: [{ update_id: 10 }, { update_id: 11, message: { text: 'a' } }, { update_id: 12, message: { text: 'b' } }] } });
    expect(await p.tick(true)).toBe(2);
    expect(polls(TELEGRAM)[1].path).toContain('offset=10');
    expect(got.map((d) => d.key)).toEqual(['11', '12']);

    fake.reply = () => ({ body: { ok: true, result: [{ update_id: 12 }] } });
    expect(await p.tick(true)).toBe(0);
    expect(polls(TELEGRAM)[2].path).toContain('offset=12');
  });

  it('Asana: the 412 answer gives the first sync token, the next call sends it and each event starts one run', async () => {
    const a = app();
    await connect(a, 'asana', { token: 'ASANA-POLL-0001' }, { resource: '1200000000000001' });
    const got: Delivery[] = [];
    const p = poller(a, got);
    fake.reply = () => ({ status: 412, body: { sync: 'tok-1', errors: [{ message: 'Sync token invalid or too old' }] } });
    expect(await p.tick(true)).toBe(0);
    expect(polls('app.asana.com')[0].path).toBe('/api/1.0/events?resource=1200000000000001');

    fake.reply = () => ({ body: { sync: 'tok-2', has_more: false, data: [{ created_at: '2026-01-01T00:00:00Z', action: 'changed', resource: { gid: '9' } }, { created_at: '2026-01-01T00:00:05Z', action: 'added', resource: { gid: '10' } }] } });
    expect(await p.tick(true)).toBe(2);
    expect(polls('app.asana.com')[1].path).toBe('/api/1.0/events?resource=1200000000000001&sync=tok-1');
    expect(got.map((d) => d.key)).toEqual(['2026-01-01T00:00:00Z:9:changed', '2026-01-01T00:00:05Z:10:added']);

    fake.reply = () => ({ body: { sync: 'tok-3', has_more: false, data: [] } });
    await p.tick(true);
    expect(polls('app.asana.com')[2].path).toContain('sync=tok-2');
  });

  it('Notion: queries the database with POST, and an edited page starts a new run', async () => {
    const a = app();
    const db = 'a'.repeat(32);
    await connect(a, 'notion', { token: 'secret_NOTION-POLL' }, { database_id: db });
    const got: Delivery[] = [];
    const p = poller(a, got);
    fake.reply = () => ({ body: { results: [{ id: 'p1', last_edited_time: 't1' }] } });
    expect(await p.tick(true)).toBe(0);
    const first = polls('api.notion.com')[0];
    expect([first.method, first.path, first.headers['notion-version']]).toEqual(['POST', `/v1/databases/${db}/query`, '2022-06-28']);
    expect(JSON.parse(first.body)).toEqual({ sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }], page_size: 25 });

    fake.reply = () => ({ body: { results: [{ id: 'p2', last_edited_time: 't3' }, { id: 'p1', last_edited_time: 't2' }] } });
    expect(await p.tick(true)).toBe(2);
    expect(got.map((d) => d.key)).toEqual(['p1:t2', 'p2:t3']);
    expect(await p.tick(true)).toBe(0);
  });

  it('Airtable: lists a view with the base, table and view of the connection and starts a run per new record', async () => {
    const a = app();
    await connect(a, 'airtable', { token: 'pat.AIRTABLE.POLL' }, { base: 'appAAAAAAAAAAAA', table: 'Tasks', view: 'Open tasks' });
    const got: Delivery[] = [];
    const p = poller(a, got);
    fake.reply = () => ({ body: { records: [{ id: 'rec1', fields: {} }] } });
    expect(await p.tick(true)).toBe(0);
    expect(polls('api.airtable.com')[0].path).toBe('/v0/appAAAAAAAAAAAA/Tasks?view=Open+tasks&pageSize=100');
    fake.reply = () => ({ body: { records: [{ id: 'rec1', fields: {} }, { id: 'rec2', fields: { Name: 'x' } }] } });
    expect(await p.tick(true)).toBe(1);
    expect(got[0]).toMatchObject({ key: 'rec2', payload: { fields: { Name: 'x' } } });
  });
});
