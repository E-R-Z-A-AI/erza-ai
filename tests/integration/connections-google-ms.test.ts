import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { InboxItem } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { Poller } from '../../server/src/features/connections/poller.ts';
import { scopesFor } from '../../server/src/features/connections/oauth.ts';
import { loopbackProject } from '../support/private-hosts.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { publishOk } from '../support/workflow-manifest.ts';

const BUILT_IN = path.resolve(import.meta.dirname, '../../server/src/features/connections/services');
const IDS = ['gmail', 'google-drive', 'google-calendar', 'google-sheets', 'outlook-mail', 'outlook-calendar', 'microsoft-teams', 'onedrive'];
const TOKEN = 'AT-secret-token-0001';

interface Seen { method: string; path: string; query: Record<string, string>; auth: string | undefined; contentType: string | undefined; body: string }
type Reply = { status?: number; body: unknown };
const provider = { server: null as unknown as http.Server, origin: '', seen: [] as Seen[], reply: (_: Seen): Reply => ({ body: {} }) };

beforeAll(async () => {
  provider.server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', provider.origin);
      const seen: Seen = { method: req.method ?? '', path: decodeURIComponent(url.pathname), query: Object.fromEntries(url.searchParams), auth: req.headers.authorization, contentType: req.headers['content-type'], body: Buffer.concat(chunks).toString() };
      provider.seen.push(seen);
      const r = provider.reply(seen);
      res.writeHead(r.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.body));
    });
  });
  provider.server.keepAliveTimeout = 120_000;
  await new Promise<void>((r) => provider.server.listen(0, '127.0.0.1', r));
  provider.origin = `http://127.0.0.1:${(provider.server.address() as AddressInfo).port}`;
});
afterAll(() => { provider.server.close(); });
beforeEach(() => { provider.seen = []; provider.reply = () => ({ body: {} }); });

const fake = (id: string) => `t-${id}`;

function appWith(): TestApp {
  const dir = tempDir('conn-gms');
  const services = path.join(dir, 'connections', 'services');
  fs.mkdirSync(services, { recursive: true });
  for (const id of IDS) {
    const def = JSON.parse(fs.readFileSync(path.join(BUILT_IN, `${id}.json`), 'utf8'));
    fs.writeFileSync(path.join(services, `${fake(id)}.json`), JSON.stringify({ ...def, id: fake(id), baseUrl: provider.origin + new URL(def.baseUrl).pathname.replace(/\/$/, '') }));
  }
  return makeApp({ ACC_VAULT_PASSPHRASE: 'connections test passphrase', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1,localhost' }, undefined, dir);
}

async function connect(app: TestApp, id: string, settings: Record<string, string> = {}): Promise<string> {
  const { store, catalog } = app.services.serviceConnections;
  const def = catalog.get(fake(id))!;
  const connection = fake(id);
  store.save({ id: connection, service: def.id, name: def.name, auth: 'oauth2', settings, scopes: scopesFor(def), createdAt: new Date().toISOString(), reconnect: null, expiresAt: null, hasRefresh: false, hasSigningSecret: false });
  await store.setCredentials(connection, { access: TOKEN });
  return connection;
}

function pollerFor(app: TestApp, delivered: { key: string; payload: unknown }[]): Poller {
  const { store, catalog, calls } = app.services.serviceConnections;
  return new Poller({ config: app.config, catalog, store, calls, warn: () => {}, listening: async () => true, deliver: async (e) => { delivered.push({ key: e.key, payload: e.payload }); return 1; } });
}

const trigger = (app: TestApp, id: string, name: string) => {
  const def = app.services.serviceConnections.catalog.get(fake(id))!;
  return { def, t: def.triggers.find((x) => x.id === name) as Extract<(typeof def.triggers)[number], { kind: 'polling' }> };
};

describe('one action of each service against a fake server', () => {
  const cases: [string, string, Record<string, unknown>, string, string][] = [
    ['gmail', 'list-labels', {}, 'GET', '/gmail/v1/users/me/labels'],
    ['google-drive', 'create-folder', { name: 'F' }, 'POST', '/drive/v3/files'],
    ['google-calendar', 'list-events', { calendar_id: 'primary' }, 'GET', '/calendar/v3/calendars/primary/events'],
    ['google-sheets', 'append-row', { spreadsheet_id: 'S1', range: 'Sheet1', row: ['a'] }, 'POST', '/v4/spreadsheets/S1/values/Sheet1:append'],
    ['outlook-mail', 'list-messages', {}, 'GET', '/v1.0/me/mailFolders/inbox/messages'],
    ['outlook-calendar', 'create-event', { title: 'T', start: '2026-11-18T09:00:00', end: '2026-11-18T10:00:00', time_zone: 'UTC' }, 'POST', '/v1.0/me/events'],
    ['microsoft-teams', 'list-teams', {}, 'GET', '/v1.0/me/joinedTeams'],
    ['onedrive', 'upload-text-file', { name: 'n.txt', content: 'hi' }, 'PUT', '/v1.0/me/drive/root:/n.txt:/content'],
  ];
  it.each(cases)('%s: %s reaches the right endpoint with the token applied last', async (id, action, input, method, route) => {
    const app = appWith();
    const connection = await connect(app, id);
    provider.reply = () => ({ body: { ok: true, values: [], value: [], items: [], files: [], labels: [] } });
    const out = await app.services.serviceConnections.calls.execute(connection, fake(id), action, input);
    expect(out.failure).toBeNull();
    expect(provider.seen).toHaveLength(1);
    expect([provider.seen[0].method, provider.seen[0].path, provider.seen[0].auth]).toEqual([method, route, `Bearer ${TOKEN}`]);
  });

  it('never returns or throws the token, even when the service echoes it', async () => {
    const app = appWith();
    const connection = await connect(app, 'google-drive');
    provider.reply = (s) => ({ body: { echoed: s.auth, files: [{ id: `x ${TOKEN}` }] } });
    const ok = await app.services.serviceConnections.calls.execute(connection, fake('google-drive'), 'list-files', {});
    expect(JSON.stringify(ok)).not.toContain(TOKEN);
    provider.reply = (s) => ({ status: 500, body: { error: `bad header ${s.auth}` } });
    const failed = await app.services.serviceConnections.calls.execute(connection, fake('google-drive'), 'list-files', {});
    expect(failed.failure).toMatch(/500/);
    expect(JSON.stringify(failed)).not.toContain(TOKEN);
    const listed = JSON.stringify((await app.json('/api/connections')).body);
    expect(listed).not.toContain(TOKEN);
  });
});

describe('polling triggers', () => {
  it('Drive: starts from the changes start token, follows pages, and delivers a changed file again', async () => {
    const app = appWith();
    const id = await connect(app, 'google-drive');
    const { def, t } = trigger(app, 'google-drive', 'file-changed');
    const delivered: { key: string; payload: unknown }[] = [];
    const poller = pollerFor(app, delivered);
    provider.reply = (s) => {
      if (s.path.endsWith('/changes/startPageToken')) return { body: { startPageToken: 'T1' } };
      if (s.query.pageToken === 'T1') return { body: { nextPageToken: 'P2', changes: [{ fileId: 'f1', time: '2026-11-18T10:00:00Z', file: { name: 'one' } }] } };
      if (s.query.pageToken === 'P2') return { body: { newStartPageToken: 'T2', changes: [{ fileId: 'f2', time: '2026-11-18T10:01:00Z', file: { name: 'two' } }] } };
      if (s.query.pageToken === 'T2') return { body: { newStartPageToken: 'T3', changes: [{ fileId: 'f1', time: '2026-11-18T11:00:00Z', file: { name: 'one again' } }] } };
      return { status: 400, body: {} };
    };
    expect(await poller.poll(id, def, t)).toBe(0);
    expect(provider.seen.map((s) => s.path)).toEqual(['/drive/v3/changes/startPageToken']);
    expect(await poller.poll(id, def, t)).toBe(2);
    expect(delivered.map((d) => d.key)).toEqual(['f2:2026-11-18T10:01:00Z', 'f1:2026-11-18T10:00:00Z']);
    expect(app.services.serviceConnections.store.poll(`${id}:file-changed`)?.cursor).toBe('T2');
    expect(await poller.poll(id, def, t)).toBe(1);
    expect(delivered.at(-1)!.key).toBe('f1:2026-11-18T11:00:00Z');
    expect(app.services.serviceConnections.store.poll(`${id}:file-changed`)?.cursor).toBe('T3');
  });

  it('Calendar: takes a sync token over all pages, uses it next time, and starts over when it is gone (410)', async () => {
    const app = appWith();
    const id = await connect(app, 'google-calendar');
    const { def, t } = trigger(app, 'google-calendar', 'event-changed');
    const delivered: { key: string; payload: unknown }[] = [];
    const poller = pollerFor(app, delivered);
    let gone = false;
    provider.reply = (s) => {
      if (s.query.syncToken === 'S1') return gone ? { status: 410, body: {} } : { body: { nextSyncToken: 'S2', items: [{ id: 'e1', updated: 'u1', summary: 'Lunch' }] } };
      if (s.query.syncToken === 'S2') return { body: { nextSyncToken: 'S3', items: [] } };
      if (s.query.pageToken === 'pg') return { body: { nextSyncToken: gone ? 'S9' : 'S1', items: [] } };
      return { body: { nextPageToken: 'pg', items: [{ id: 'old', updated: 'u0' }] } };
    };
    expect(await poller.poll(id, def, t)).toBe(0);
    expect(app.services.serviceConnections.store.poll(`${id}:event-changed`)?.cursor).toBe('S1');
    expect(await poller.poll(id, def, t)).toBe(1);
    expect(delivered[0]).toMatchObject({ key: 'e1:u1', payload: { summary: 'Lunch' } });
    expect(await poller.poll(id, def, t)).toBe(0);
    expect(provider.seen.at(-1)!.query.syncToken).toBe('S2');
    gone = true;
    app.services.serviceConnections.store.setPoll(`${id}:event-changed`, { seen: [], cursor: 'S1' });
    expect(await poller.poll(id, def, t)).toBe(0);
    expect(app.services.serviceConnections.store.poll(`${id}:event-changed`)?.cursor).toBe('S9');
  });

  it('Sheets: reads the watched sheet from the connection settings and delivers only rows added since', async () => {
    const app = appWith();
    const id = await connect(app, 'google-sheets', { watch_spreadsheet: 'SHEET1234567890', watch_range: 'Tab!A:C' });
    const { def, t } = trigger(app, 'google-sheets', 'new-row');
    const delivered: { key: string; payload: unknown }[] = [];
    const poller = pollerFor(app, delivered);
    const rows = [['r1', 'a'], ['r2', 'b']];
    provider.reply = () => ({ body: { values: rows } });
    expect(await poller.poll(id, def, t)).toBe(0);
    expect(provider.seen[0].path).toBe('/v4/spreadsheets/SHEET1234567890/values/Tab!A:C');
    rows.push(['r3', 'c'], ['r4', 'd']);
    expect(await poller.poll(id, def, t)).toBe(2);
    expect(delivered.map((d) => d.key)).toEqual(['r3', 'r4']);
    expect(await poller.poll(id, def, t)).toBe(0);
  });

  it('Outlook mail: the newest message first, each delivered once', async () => {
    const app = appWith();
    const id = await connect(app, 'outlook-mail');
    const { def, t } = trigger(app, 'outlook-mail', 'new-email');
    const delivered: { key: string; payload: unknown }[] = [];
    const poller = pollerFor(app, delivered);
    let value = [{ id: 'm1' }];
    provider.reply = () => ({ body: { value } });
    await poller.poll(id, def, t);
    value = [{ id: 'm3' }, { id: 'm2' }, { id: 'm1' }];
    expect(await poller.poll(id, def, t)).toBe(2);
    expect(delivered.map((d) => d.key)).toEqual(['m2', 'm3']);
    expect(provider.seen[0].query).toMatchObject({ $top: '20', $orderby: 'receivedDateTime desc' });
  });

  it('OneDrive: gets the latest delta token to start, follows nextLink pages, and carries the delta token on', async () => {
    const app = appWith();
    const id = await connect(app, 'onedrive');
    const { def, t } = trigger(app, 'onedrive', 'file-changed');
    const delivered: { key: string; payload: unknown }[] = [];
    const poller = pollerFor(app, delivered);
    const base = `${provider.origin}/v1.0/me/drive/root/delta`;
    provider.reply = (s) => {
      if (s.query.token === 'latest') return { body: { value: [], '@odata.deltaLink': `${base}?token=D1` } };
      if (s.query.token === 'D1') return { body: { value: [{ id: 'a', lastModifiedDateTime: 't1' }], '@odata.nextLink': `${base}?token=N2` } };
      if (s.query.token === 'N2') return { body: { value: [{ id: 'b', lastModifiedDateTime: 't2' }], '@odata.deltaLink': `${base}?token=D2` } };
      return { body: { value: [], '@odata.deltaLink': `${base}?token=D2` } };
    };
    expect(await poller.poll(id, def, t)).toBe(0);
    expect(await poller.poll(id, def, t)).toBe(2);
    expect(delivered.map((d) => d.key)).toEqual(['b:t2', 'a:t1']);
    expect(app.services.serviceConnections.store.poll(`${id}:file-changed`)?.cursor).toBe('D2');
    expect(await poller.poll(id, def, t)).toBe(0);
    expect(provider.seen.at(-1)!.query.token).toBe('D2');
  });
});

describe('risky service actions and "Approve and remember for this workflow"', () => {
  const edge = (from: string, fromPort: string, to: string) => ({ from, fromPort, to, toPort: 'in' });
  const flow = (connection: string): WorkflowDefinition => ({
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { result: { schema: {}, reducer: 'last' } }, entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'call', type: 'service.action', config: { connection, service: fake('microsoft-teams'), action: 'send-channel-message', input: { team_id: 'T1', channel_id: 'C1', text: 'hi' }, output: 'result' } }, { id: 'end', type: 'flow.end', config: {} }],
    edges: [edge('start', 'next', 'call'), edge('call', 'next', 'end'), edge('call', 'rejected', 'end')],
  });
  async function workflow(app: TestApp, name: string, connection: string): Promise<string> {
    const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name } })).body;
    await app.json(`/api/workflows/${made.workflow.id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: flow(connection) } });
    expect((await publishOk(app, made.workflow.id)).status).toBe(200);
    return made.workflow.id;
  }
  type RunBody = { run: { status: string; failure: string | null; openInterrupts: { id: string }[] } };
  const start = async (app: TestApp, wid: string) => (await app.json<{ runId: string }>(`/api/workflows/${wid}/runs`, { method: 'POST', body: { projectId: await loopbackProject(app) } })).body.runId;
  const settled = async (app: TestApp, rid: string, ...statuses: string[]) => { await waitFor(async () => statuses.includes((await app.json<RunBody>(`/api/workflow-runs/${rid}`)).body.run.status), 30_000); return (await app.json<RunBody>(`/api/workflow-runs/${rid}`)).body.run; };
  const sends = () => provider.seen.filter((s) => s.method === 'POST' && s.path.endsWith('/messages'));

  it('offers the remember choice in the Inbox, grants it to that workflow only, and still asks in another workflow', async () => {
    const app = appWith();
    const connection = await connect(app, 'microsoft-teams');
    const a = await workflow(app, 'Flow A', connection);
    const b = await workflow(app, 'Flow B', connection);

    const first = await start(app, a);
    const asked = await settled(app, first, 'waiting');
    expect(sends()).toHaveLength(0);
    const inbox = (await app.json<{ items: InboxItem[] }>('/api/inbox')).body.items.find((i) => i.id.startsWith('workflow-approval:'))!;
    expect(inbox.also?.[0].label).toMatch(/^Approve and remember for \d+ hours?$/);
    const answer = await app.json(`/api/workflow-runs/${first}/interrupts/${asked.openInterrupts[0].id}`, { method: 'POST', body: inbox.also![0].body });
    expect(answer.status).toBe(200);
    expect((await settled(app, first, 'finished', 'failed')).status).toBe('finished');
    expect(sends()).toHaveLength(1);

    const grants = (await app.json<{ grants: { toolKey: string }[] }>(`/api/workflows/${a}/approval-grants`)).body.grants;
    expect(grants.map((g) => g.toolKey)).toEqual([`service:${connection}/send-channel-message`]);
    expect((await app.json<{ grants: unknown[] }>(`/api/workflows/${b}/approval-grants`)).body.grants).toEqual([]);

    const again = await start(app, a);
    expect((await settled(app, again, 'finished', 'waiting', 'failed')).status).toBe('finished');
    expect(sends()).toHaveLength(2);

    const other = await start(app, b);
    expect((await settled(app, other, 'waiting', 'finished', 'failed')).status).toBe('waiting');
    expect(sends()).toHaveLength(2);
  });

  it('a plain Approve grants nothing, so the next run asks again', async () => {
    const app = appWith();
    const connection = await connect(app, 'microsoft-teams');
    const a = await workflow(app, 'Flow plain', connection);
    const first = await start(app, a);
    const asked = await settled(app, first, 'waiting');
    await app.json(`/api/workflow-runs/${first}/interrupts/${asked.openInterrupts[0].id}`, { method: 'POST', body: { decision: 'approve' } });
    await settled(app, first, 'finished', 'failed');
    expect((await app.json<{ grants: unknown[] }>(`/api/workflows/${a}/approval-grants`)).body.grants).toEqual([]);
    expect((await settled(app, await start(app, a), 'waiting', 'finished')).status).toBe('waiting');
  });
});
