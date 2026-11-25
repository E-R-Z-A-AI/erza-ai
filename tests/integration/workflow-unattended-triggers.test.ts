import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowNode } from '../../contracts/workflows.ts';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { loopbackProject } from '../support/private-hosts.ts';
import { optInTriggers } from '../support/triggers.ts';
import { draftOf, publishApproved } from '../support/workflow-manifest.ts';

let server: http.Server;
let origin = '';
const sent: string[] = [];
beforeAll(async () => {
  server = http.createServer((req, res) => { if (req.url?.startsWith('/send')) sent.push(req.url); res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

const TOKEN = 'tok-unattended-0123456789';

function appWithService(): TestApp {
  const dir = tempDir('unattended');
  const services = path.join(dir, 'connections', 'services');
  fs.mkdirSync(services, { recursive: true });
  fs.writeFileSync(path.join(services, 'fakekey.json'), JSON.stringify({
    id: 'fakekey', name: 'fakekey', category: 'custom', icon: 'plug', docs: origin, baseUrl: origin, auth: { kind: 'api_key', in: 'header', name: 'X-Key' },
    actions: [{ id: 'send', title: 'Send', summary: 'Sends.', method: 'POST', path: '/send', body: { text: 'hi' }, input: { type: 'object', properties: {} }, risky: 'send' }], triggers: [],
  }));
  return makeApp({ ACC_VAULT_PASSPHRASE: 'unattended test passphrase', ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1' }, undefined, dir);
}

const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });
const flow = (entry: WorkflowNode, connection: string, inputs: Record<string, unknown> = { type: 'object', properties: {} }): WorkflowDefinition => ({
  schemaVersion: 1, inputs, outputs: { type: 'object', properties: {} }, state: { result: { schema: {}, reducer: 'last' } }, entry: entry.id,
  nodes: [entry, { id: 'call', type: 'service.action', config: { connection, service: 'fakekey', action: 'send', input: {}, output: 'result' } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [edge(entry.id, 'call'), edge('call', 'end'), edge('call', 'end', 'rejected')],
});
const runState = async (app: TestApp, runId: string) => (await app.json<{ run: RunState }>(`/api/workflow-runs/${runId}`)).body.run;
const latestRun = (app: TestApp, wid: string) => waitFor(async () => (await app.json<{ runs: { id: string }[] }>(`/api/workflows/${wid}/runs`)).body.runs[0]?.id ?? null, 30_000);
// Waits in the Inbox with nobody answering, and the service is never called.
async function waitsForAPerson(app: TestApp, runId: string): Promise<void> {
  const run = await waitFor(async () => { const r = await runState(app, runId); return r.status === 'waiting' && r.openInterrupts.length ? r : null; }, 30_000);
  expect(run.openInterrupts[0].allowed).toContain('approve');
  await new Promise((r) => setTimeout(r, 1_000));
  expect((await runState(app, runId)).status).toBe('waiting');
}

describe('runs started without a person', () => {
  it('a token webhook, a form and a schedule that reach a risky action wait in the Inbox and never run it; the audit holds no token, value or form key', async () => {
    const app = appWithService();
    try {
      sent.length = 0;
      const connection = (await app.json<{ connection: { id: string } }>('/api/connections', { method: 'POST', body: { service: 'fakekey', credentials: { key: 'KEY-unattended-01' } } })).body.connection.id;
      expect((await app.json('/api/workflow-secrets/HOOK_TOKEN', { method: 'PUT', body: { value: TOKEN } })).status).toBe(200);

      await optInTriggers(app);
      const hook = await draftOf(app, flow({ id: 'start', type: 'trigger.webhook', config: { mode: 'token', secret: 'HOOK_TOKEN' } }, connection), 'Hook');
      await publishApproved(app, hook);
      const called = await app.request(`/hooks/workflows/${hook}?secretish=query-value-xyz`, { method: 'POST', body: '{"note":"body-value-xyz"}', headers: { 'x-erza-token': TOKEN }, token: null });
      expect(called.status).toBe(202);
      await waitsForAPerson(app, ((await called.json()) as { runId: string }).runId);

      const form = await draftOf(app, flow({ id: 'start', type: 'trigger.form', config: { title: 'Ask' } }, connection, { type: 'object', properties: { name: { type: 'string' } } }), 'Form');
      await publishApproved(app, form);
      const page = await (await app.request(`/forms/${form}`, { token: null })).text();
      const csrf = /name="_csrf" value="([^"]+)"/.exec(page)![1];
      const submitted = await app.request(`/forms/${form}`, { method: 'POST', token: null, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ _csrf: csrf, name: 'form-value-xyz' }).toString() });
      expect(submitted.status).toBe(200);
      await waitsForAPerson(app, await latestRun(app, form));

      const timed = await draftOf(app, flow({ id: 'start', type: 'trigger.schedule', config: {} }, connection), 'Timed');
      await publishApproved(app, timed);
      await waitsForAPerson(app, await app.services.workflowRuns.service.start({ workflowId: timed, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: await loopbackProject(app), trigger: { kind: 'schedule', id: 's1' } }));

      expect(sent).toEqual([]);
      const audit = await waitFor(async () => { const text = fs.existsSync(app.config.auditFile) ? fs.readFileSync(app.config.auditFile, 'utf8') : ''; return text.includes('form submission') && text.includes('webhook delivery') ? text : null; }, 10_000);
      expect(audit).toContain('form page');
      for (const secret of [TOKEN, 'query-value-xyz', 'body-value-xyz', 'form-value-xyz', csrf]) expect(audit, secret).not.toContain(secret);
      const formKey = await app.services.workflowSecrets.resolve(`system:${app.config.formKeyName}`, PERSONAL_SCOPE);
      expect(formKey).toBeTruthy();
      expect(audit).not.toContain(formKey!);
    } finally { await app.services.databases.close(); }
  }, 180_000);
});
