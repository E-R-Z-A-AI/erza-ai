import { loopbackProject } from '../support/private-hosts.ts';
import { optInTriggers } from '../support/triggers.ts';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { InboxResponse } from '../../contracts/api.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import type { RunState } from '../../server/src/features/workflows/engine/port.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { draftOf, publish, publishApproved, saveDefinition } from '../support/workflow-manifest.ts';

let server: http.Server;
let origin = '';
let hits = 0;
beforeAll(async () => {
  server = http.createServer((_req, res) => { hits += 1; res.setHeader('content-type', 'application/json'); res.end('{"ok":true}'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });
const flow = (settings?: WorkflowDefinition['settings']): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { page: { schema: {}, reducer: 'last' } }, entry: 'hook',
  nodes: [
    { id: 'hook', type: 'trigger.webhook', config: { secret: 'HOOK' } },
    { id: 'call', type: 'http.request', config: { method: 'POST', url: `${origin}/send`, output: 'page' } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [edge('hook', 'call'), edge('call', 'end')],
  ...(settings ? { settings } : {}),
});

const env = { ACC_EGRESS_PRIVATE_HOSTS: '127.0.0.1' };
const status = async (app: TestApp, runId: string) => (await app.json<{ run: RunState }>(`/api/workflow-runs/${runId}`)).body.run;
const manual = async (app: TestApp, id: string) => (await app.json<{ runId: string }>(`/api/workflows/${id}/runs`, { method: 'POST', body: { projectId: await loopbackProject(app) } })).body.runId;
const asked = async (app: TestApp) => waitFor(async () => (await app.json<InboxResponse>('/api/inbox')).body.items.find((i) => i.id.startsWith('workflow-approval:')) ?? null, 30_000);

describe('the three-way rule over a real run', () => {
  it('parks a send that follows an untrusted trigger, runs it once when approved, and refuses a duplicate answer', async () => {
    const app = makeApp(env);
    await optInTriggers(app);
    try {
      hits = 0;
      const id = await draftOf(app, flow());
      await publishApproved(app, id);
      const run = await manual(app, id);
      const item = await asked(app);
      expect((await status(app, run)).status).toBe('waiting');
      expect(hits).toBe(0);
      expect((await app.json(item.action!.path, { method: 'POST', body: item.action!.body })).status).toBe(200);
      await waitFor(async () => (await status(app, run)).status === 'finished', 30_000);
      expect(hits).toBe(1);
      expect((await app.json(item.action!.path, { method: 'POST', body: item.action!.body })).status).toBeGreaterThanOrEqual(400);
      expect(hits).toBe(1);
    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('a declined permit on a step with no rejected route fails the run and sends nothing', async () => {
    const app = makeApp(env);
    await optInTriggers(app);
    try {
      hits = 0;
      const id = await draftOf(app, flow());
      await publishApproved(app, id);
      const run = await manual(app, id);
      const item = await asked(app);
      await app.json(item.dismiss!.path, { method: 'POST', body: item.dismiss!.body });
      await waitFor(async () => (await status(app, run)).status === 'failed', 30_000);
      expect(JSON.stringify(await status(app, run))).toMatch(/declined/);
      expect(hits).toBe(0);

    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('an unattended webhook run waits in the Inbox and never approves itself', async () => {
    const app = makeApp(env);
    await optInTriggers(app);
    try {
      hits = 0;
      const id = await draftOf(app, flow());
      await publishApproved(app, id);
      const run = await app.services.workflowRuns.service.start({ workflowId: id, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), trigger: { kind: 'webhook', id: 'x' } });
      await asked(app);
      await new Promise((r) => setTimeout(r, 1_500));
      expect((await status(app, typeof run === 'string' ? run : (run as { runId: string }).runId)).status).toBe('waiting');
      expect(hits).toBe(0);
    } finally { await app.services.databases.close(); }
  }, 120_000);

  it('the opt-out is only a request until the person approves it with the flag; the next version that adds an outbound step asks again', async () => {
    const app = makeApp(env);
    await optInTriggers(app);
    try {
      hits = 0;
      const without = await draftOf(app, flow({ threeWayOff: true }), 'No flag');
      const first = await publish(app, without);
      expect(first.body.approval).toBe('required');
      expect(first.body.diff.widened).toContain('threeWayOff');
      await app.json(`/api/workflows/${without}/versions/${first.body.version.id}/approve`, { method: 'POST', body: { manifestHash: first.body.manifestHash } });
      const parked = await manual(app, without);
      await asked(app);
      expect((await status(app, parked)).status).toBe('waiting');
      expect(hits).toBe(0);

      const flagged = await draftOf(app, flow({ threeWayOff: true }), 'With flag');
      const v1 = await publish(app, flagged);
      expect((await app.json(`/api/workflows/${flagged}/versions/${v1.body.version.id}/approve`, { method: 'POST', body: { manifestHash: v1.body.manifestHash, threeWayOff: true } })).status).toBe(200);
      const run = await manual(app, flagged);
      await waitFor(async () => (await status(app, run)).status === 'finished', 30_000);
      expect(hits).toBe(1);

      const more = flow({ threeWayOff: true });
      more.nodes.splice(2, 0, { id: 'again', type: 'http.request', config: { method: 'POST', url: `${origin}/again`, output: 'page' } });
      more.edges = [edge('hook', 'call'), edge('call', 'again'), edge('again', 'end')];
      await saveDefinition(app, flagged, more);
      const v2 = await publish(app, flagged);
      expect(v2.body.approval).toBe('required');
      expect(v2.body.diff.widened).toEqual(expect.arrayContaining(['outbound']));
    } finally { await app.services.databases.close(); }
  }, 180_000);
});
