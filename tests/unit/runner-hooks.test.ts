import http from 'node:http';
import type net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { cel, edge, text } from '../../server/src/features/workflows/nodes/sample.ts';
import { runnerBindings } from '../../server/src/features/workflows/standalone/bindings.ts';
import { runnerConfig } from '../../server/src/features/workflows/standalone/config.ts';
import { Host, type EnvSchema } from '../../server/src/features/workflows/standalone/host.ts';
import { serve } from '../../server/src/features/workflows/standalone/http/server.ts';
import { FileRunStore, type RunRecord } from '../../server/src/features/workflows/standalone/store.ts';
import { signWebhook, WEBHOOK_DELIVERY, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP } from '../../server/src/features/workflows/webhook-sign.ts';
import { tempDir } from '../support/fixture.ts';

const SECRET = 'hook-secret-0123456789';
const HOOKED: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start',
  state: { got: { schema: { type: 'number' }, reducer: 'last' }, event: { schema: { type: 'object' }, reducer: 'last' }, url: text() },
  nodes: [
    { id: 'start', type: 'trigger.webhook', config: { secret: 'HOOK_SECRET' } },
    { id: 'keep', type: 'data.set', config: { key: 'got', value: cel('inputs.body.n') } },
    { id: 'wait', type: 'flow.wait_event', config: { secret: 'HOOK_SECRET', output: 'event', urlOutput: 'url' } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [edge('start', 'keep'), edge('keep', 'wait'), edge('wait', 'end'), edge('wait', 'end', 'timeout')],
};
const MANUAL: WorkflowDefinition = { ...HOOKED, nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...HOOKED.nodes.slice(1)] };
const SCHEMA = { schemaVersion: 1, env: [], secrets: [{ name: 'HOOK_SECRET' }], models: [], egressHosts: [], runtimes: [], sandbox: [] } as unknown as EnvSchema;
const open: http.Server[] = [];
afterEach(() => { for (const s of open.splice(0)) { s.closeAllConnections(); s.close(); } });

async function start(def: WorkflowDefinition, env: Record<string, string> = { HOOK_SECRET: SECRET }) {
  const store = new FileRunStore(tempDir('hook-state'));
  const config = runnerConfig({ RUNNER_HTTP_TOKEN: 'server-token-1', RUNNER_WEBHOOK_WINDOW_MS: '60000' });
  const host = new Host({ def, schema: SCHEMA, store, bindings: runnerBindings(tempDir('hook-root'), config, env, []), config, env });
  const server = serve(host, config, { hooks: { host, def, store, env } });
  open.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, store };
}

const signed = (url: string, body: unknown, o: { secret?: string; at?: number; delivery?: string } = {}) => {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor((o.at ?? Date.now()) / 1000));
  const delivery = o.delivery ?? `d-${Math.random().toString(36).slice(2)}`;
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', [WEBHOOK_TIMESTAMP]: timestamp, [WEBHOOK_DELIVERY]: delivery, [WEBHOOK_SIGNATURE]: signWebhook(o.secret ?? SECRET, timestamp, delivery, raw) }, body: raw });
};

async function settled(store: FileRunStore, id: string, status: string): Promise<RunRecord> {
  for (let i = 0; i < 100; i++) { const r = store.get(id); if (r?.status === status) return r; await new Promise((x) => setTimeout(x, 20)); }
  throw new Error(`run ${id} never reached ${status}: ${JSON.stringify(store.get(id)?.status)}`);
}

describe('trigger.webhook and flow.wait_event in the runner (phase 4)', () => {
  it('a signed call starts the run without the bearer token, and a signed call to the resume address wakes its wait', async () => {
    const { url, store } = await start(HOOKED);
    const res = await signed(`${url}/hooks/start`, { n: 7 });
    expect(res.status).toBe(202);
    const { runId } = await res.json() as { runId: string };
    const waiting = await settled(store, runId, 'waiting');
    expect(waiting.vars.values).toMatchObject({ got: 7, url: `/hooks/workflows/runs/${runId}/resume/wait` });
    const woke = await signed(`${url}/hooks/workflows/runs/${runId}/resume/wait`, { paid: true });
    expect(woke.status).toBe(202);
    expect((await settled(store, runId, 'finished')).vars.values.event).toEqual({ paid: true });
    expect((await signed(`${url}/hooks/workflows/runs/${runId}/resume/wait`, { paid: true })).status).toBe(404);
    expect((await fetch(`${url}/run`, { method: 'POST', body: '{}' })).status).toBe(401);
  });

  it('a bundle whose webhook is in token mode gets no start route, so its token is never read as a signing key', async () => {
    const token: WorkflowDefinition = { ...HOOKED, nodes: [{ id: 'start', type: 'trigger.webhook', config: { mode: 'token', secret: 'HOOK_SECRET' } }, ...HOOKED.nodes.slice(1)] };
    const { url } = await start(token);
    expect((await signed(`${url}/hooks/start`, { n: 1 })).status).toBe(404);
  });

  it('refuses a wrong signature, an old call, missing headers and a replay, and starts nothing', async () => {
    const { url, store } = await start(HOOKED);
    expect((await signed(`${url}/hooks/start`, { n: 1 }, { secret: 'wrong-secret' })).status).toBe(401);
    expect((await signed(`${url}/hooks/start`, { n: 1 }, { at: Date.now() - 5 * 60_000 })).status).toBe(401);
    expect((await fetch(`${url}/hooks/start`, { method: 'POST', body: '{}' })).status).toBe(400);
    expect(store.ids()).toEqual([]);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const headers = { [WEBHOOK_TIMESTAMP]: timestamp, [WEBHOOK_DELIVERY]: 'same-delivery', [WEBHOOK_SIGNATURE]: signWebhook(SECRET, timestamp, 'same-delivery', '{"n":2}') };
    expect((await fetch(`${url}/hooks/start`, { method: 'POST', headers, body: '{"n":2}' })).status).toBe(202);
    expect((await fetch(`${url}/hooks/start`, { method: 'POST', headers, body: '{"n":2}' })).status).toBe(409);
  });

  it('a bundle that does not start from a webhook, or whose secret is not set, takes no call', async () => {
    expect((await signed(`${(await start(MANUAL)).url}/hooks/start`, { n: 1 })).status).toBe(404);
    expect((await signed(`${(await start(HOOKED, {})).url}/hooks/start`, { n: 1 })).status).toBe(404);
  });
});

describe('exporting a hooked workflow', () => {
  it('declares the hook secrets in env.schema.json and refuses a wait for an outside call in a chat bundle', async () => {
    const { buildEnvSchema } = await import('../../server/src/features/export/env-schema.ts');
    const { chatRefusals } = await import('../../server/src/features/export/chat/lint.ts');
    const schema = buildEnvSchema({ definition: HOOKED } as never, new Map());
    expect(schema.secrets.map((s) => s.name)).toEqual(['HOOK_SECRET']);
    const chat = { ...HOOKED, nodes: [{ id: 'start', type: 'trigger.chat', config: {} }, ...HOOKED.nodes.slice(1)] } as WorkflowDefinition;
    expect(chatRefusals(chat).join(' ')).toMatch(/"wait" cannot be in a chat bundle/);
  });
});
