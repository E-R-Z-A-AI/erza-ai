import { describe, expect, it } from 'vitest';
import type { SchedulesResponse } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowNode } from '../../contracts/workflows.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { signWebhook } from '../../server/src/features/workflows/index.ts';
import { TAILSCALE_LOGIN_HEADER } from '../../server/src/shared/remote.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { optInTriggers } from '../support/triggers.ts';
import { draftOf, publish, publishApproved } from '../support/workflow-manifest.ts';

const HOST = 'mybox.tail1234.ts.net';
const ALICE = 'alice@example.com';
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });
const flow = (entry: WorkflowNode, projectId?: string, inputs: Record<string, unknown> = { type: 'object', properties: {} }): WorkflowDefinition => ({
  schemaVersion: 1, inputs, outputs: { type: 'object', properties: {} }, state: {}, entry: entry.id,
  nodes: [entry, { id: 'end', type: 'flow.end', config: {} }], edges: [edge(entry.id, 'end')], ...(projectId ? { settings: { projectId } } : {}),
});
const hookNode: WorkflowNode = { id: 'start', type: 'trigger.webhook', config: { secret: 'HOOK_SIGN' } };
const formNode: WorkflowNode = { id: 'start', type: 'trigger.form', config: { title: 'Ask' } };

const app = (env: Record<string, string> = {}) => {
  const a = makeApp({ ACC_VAULT_PASSPHRASE: 'trigger defaults passphrase', ACC_SCHEDULE_BUDGET_USD_PER_DAY: '5', ACC_REMOTE_HOSTS: HOST, ACC_REMOTE_USERS: ALICE, ACC_REMOTE_FULL: '1', ...env });
  return a;
};
const project = async (a: TestApp, name: string) => (await a.json<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { name } })).body.project.id;
let delivery = 0;
const call = (a: TestApp, wid: string) => {
  const ts = String(Math.floor(Date.now() / 1000));
  const id = `d-${++delivery}`;
  return a.request(`/hooks/workflows/${wid}`, { method: 'POST', body: '{}', token: null, headers: { 'x-erza-timestamp': ts, 'x-erza-delivery': id, 'x-erza-signature': signWebhook('sign-secret', ts, id, '{}') } });
};
const setting = (a: TestApp, key: string, value: string) => a.json(`/api/settings/${key}`, { method: 'PUT', body: { value, confirmDangerous: true } });
const audit = (a: TestApp, action: string) => a.services.audit.snapshot({}).rows.filter((r) => r.action === action);
const schedule = async (a: TestApp, projectId: string, cadence: unknown) => a.json<SchedulesResponse & { error?: string }>('/api/schedules', { method: 'POST', body: { projectId, title: `T ${cadence && JSON.stringify(cadence)}`, job: 'workflow', workflowId: 'w-none', cadence, timeZone: 'UTC' } });
const trusted = (a: TestApp, title: string) => {
  const s = a.services.schedules.store.list().find((x) => x.title === title)!;
  a.services.schedules.store.update(s.id, { trust: { at: new Date().toISOString(), sessionId: 'manual' } });
  return s.id;
};
// Due a slot ago, so the next tick owes one run.
const due = (a: TestApp, id: string) => a.services.schedules.store.update(id, { enabled: true, trust: { at: new Date().toISOString(), sessionId: 'manual' }, lastDueAt: new Date(Date.now() - 25 * 3_600_000).toISOString() });
const lastOutcome = (a: TestApp, id: string) => a.services.schedules.store.get(id)!.runs[0]?.outcome;

describe('workflow triggers with safe defaults', () => {
  it('serves a form by default, with no switch set', async () => {
    const a = app();
    try {
      const wid = await draftOf(a, flow(formNode, undefined, { type: 'object', properties: { name: { type: 'string' } } }), 'Form');
      expect((await publishApproved(a, wid)).version).toBeTruthy();
      expect((await a.request(`/forms/${wid}`, { token: null })).status).toBe(200);
    } finally { await a.services.databases.close(); }
  }, 60_000);

  it('creates a cron schedule turned off; only the person at this computer turns it on, and that is audited', async () => {
    const a = app();
    try {
      const p = await project(a, 'Cron');
      const cron = { kind: 'cron', expr: '0 9 * * *' };
      expect((await a.json('/api/schedules', { method: 'POST', body: { projectId: p, title: 'Born on', job: 'workflow', workflowId: 'w', cadence: cron, timeZone: 'UTC', enabled: true } })).status).toBe(409);
      const made = await schedule(a, p, cron);
      expect(made.status).toBe(201);
      const s = made.body.schedules.find((x) => x.cadence.kind === 'cron')!;
      expect(s.enabled).toBe(false);
      trusted(a, s.title);
      const on = { method: 'PATCH', body: { enabled: true } };
      expect((await a.request(`/api/schedules/${s.id}`, { ...on, token: a.token })).status).toBe(403);
      const phone = await a.request(`/api/schedules/${s.id}`, { ...on, headers: { host: HOST, [TAILSCALE_LOGIN_HEADER]: ALICE } });
      expect(phone.status).toBe(403);
      expect(((await phone.json()) as { error: string }).error).toMatch(/only on this computer/);
      const agent = a.sessions.tokens.issue({ sessionId: 's-agent', projectId: p });
      expect((await a.request(`/api/schedules/${s.id}`, { ...on, token: agent })).status).toBe(403);
      expect(a.services.schedules.store.get(s.id)!.enabled).toBe(false);
      expect((await a.json(`/api/schedules/${s.id}`, on)).status).toBe(200);
      expect(a.services.schedules.store.get(s.id)!.enabled).toBe(true);
      expect(audit(a, 'schedule enabled').some((r) => r.detail.includes(s.title))).toBe(true);
    } finally { await a.services.databases.close(); }
  }, 60_000);

  it('refuses webhooks and minute schedules until the project opts in, then takes them, and only in that project', async () => {
    const a = app();
    try {
      await a.services.workflowSecrets.put('HOOK_SIGN', 'sign-secret', { kind: 'personal', id: 'owner' });
      const inside = await project(a, 'Inside');
      const outside = await project(a, 'Outside');
      const wid = await draftOf(a, flow(hookNode, inside), 'Hook inside');
      const refused = await publish(a, wid);
      expect(refused.status).toBe(409);
      expect(JSON.stringify(refused.body)).toMatch(/Webhooks are off in this project/);
      expect((await schedule(a, inside, { kind: 'minutes', every: 10 })).body.error).toMatch(/Schedules every few minutes are off in this project/);

      await optInTriggers(a, inside, { webhooks: true, minuteSchedules: true });
      expect(audit(a, 'project triggers changed').at(-1)).toMatchObject({ projectId: inside, outcome: 'turned on: webhooks, minuteSchedules' });
      await publishApproved(a, wid);
      expect((await call(a, wid)).status).toBe(202);
      expect((await schedule(a, inside, { kind: 'minutes', every: 10 })).status).toBe(201);

      const elsewhere = await draftOf(a, flow(hookNode, outside), 'Hook outside');
      expect((await publish(a, elsewhere)).status).toBe(409);
      expect((await schedule(a, outside, { kind: 'minutes', every: 10 })).status).toBe(409);
      const minuteOutside = a.services.schedules.store.add({ projectId: outside, title: 'Sneaked in', prompt: '', providerId: '', mode: '', cadence: { kind: 'minutes', every: 10 }, enabled: true, connections: [], timeZone: 'UTC', job: 'workflow', workflowId: 'w-none' });
      due(a, minuteOutside.id);
      await a.services.schedules.tick(scheduleEnv(a.services));
      expect(lastOutcome(a, minuteOutside.id)).toBe('skipped-off');

      // Opting out stops a webhook already published there, answered as if it did not exist.
      await a.json(`/api/projects/${inside}`, { method: 'PATCH', body: { triggers: { webhooks: false } } });
      const gone = await call(a, wid);
      expect(gone.status).toBe(404);
      expect(((await gone.json()) as { error: string }).error).toBe('No such webhook.');
      expect((await a.request('/hooks/workflows/no-such-workflow', { method: 'POST', body: '{}', token: null })).status).toBe(404);
    } finally { await a.services.databases.close(); }
  }, 90_000);

  it('turns a project opt-in on only from the page on this computer, with a confirm', async () => {
    const a = app();
    try {
      const p = await project(a, 'Guarded');
      const body = { triggers: { webhooks: true }, confirmDangerous: true };
      expect((await a.request(`/api/projects/${p}`, { method: 'PATCH', body, token: a.token })).status).toBe(403);
      const phone = await a.request(`/api/projects/${p}`, { method: 'PATCH', body, headers: { host: HOST, [TAILSCALE_LOGIN_HEADER]: ALICE } });
      expect(phone.status).toBe(403);
      const agent = a.sessions.tokens.issue({ sessionId: 's-agent', projectId: p });
      expect((await a.request(`/api/projects/${p}`, { method: 'PATCH', body, token: agent })).status).toBe(403);
      expect((await a.json(`/api/projects/${p}`, { method: 'PATCH', body: { triggers: { webhooks: true } } })).status).toBe(409);
      expect(a.registry.get(p)!.triggers).toBeUndefined();
      expect((await a.json(`/api/projects/${p}`, { method: 'PATCH', body: { triggers: { webhooks: 'yes' }, confirmDangerous: true } })).status).toBe(400);
      expect((await a.json(`/api/projects/${p}`, { method: 'PATCH', body })).status).toBe(200);
      expect(a.registry.get(p)!.triggers).toEqual({ webhooks: true });
      // Turning it off is a narrowing: a phone may do it.
      expect((await a.request(`/api/projects/${p}`, { method: 'PATCH', body: { triggers: { webhooks: false } }, headers: { host: HOST, [TAILSCALE_LOGIN_HEADER]: ALICE } })).status).toBe(200);
      expect(a.registry.get(p)!.triggers).toBeUndefined();
    } finally { await a.services.databases.close(); }
  }, 60_000);

  it('each kill switch overrides every project opt-in at once: no new run starts and the addresses answer as unknown', async () => {
    const a = app();
    try {
      await a.services.workflowSecrets.put('HOOK_SIGN', 'sign-secret', { kind: 'personal', id: 'owner' });
      const p = await optInTriggers(a, await project(a, 'Switched'), { webhooks: true, minuteSchedules: true });
      const hook = await draftOf(a, flow(hookNode, p), 'Hook');
      await publishApproved(a, hook);
      const form = await draftOf(a, flow(formNode, p, { type: 'object', properties: { name: { type: 'string' } } }), 'Form');
      await publishApproved(a, form);
      expect((await schedule(a, p, { kind: 'cron', expr: '0 9 * * *' })).status).toBe(201);
      expect((await schedule(a, p, { kind: 'minutes', every: 10 })).status).toBe(201);
      const kind = (k: string) => a.services.schedules.store.list().find((s) => s.cadence.kind === k)!.id;
      const cron = kind('cron');
      const minutes = kind('minutes');
      const env = scheduleEnv(a.services);
      const webhookRuns = async () => (await a.json<{ runs: unknown[] }>(`/api/workflows/${hook}/runs`)).body.runs.length;

      expect((await call(a, hook)).status).toBe(202);
      expect((await a.request(`/forms/${form}`, { token: null })).status).toBe(200);

      for (const key of ['ACC_WORKFLOW_WEBHOOKS', 'ACC_WORKFLOW_TRIGGERS_V2']) {
        expect((await setting(a, key, '0')).status).toBe(200);
        const before = await webhookRuns();
        const refused = await call(a, hook);
        expect(refused.status, key).toBe(404);
        expect(((await refused.json()) as { error: string }).error).toBe('No such webhook.');
        expect(await webhookRuns()).toBe(before);
        expect((await setting(a, key, '1')).status).toBe(200);
      }
      expect((await call(a, hook)).status).toBe(202);

      for (const key of ['ACC_WORKFLOW_FORMS', 'ACC_WORKFLOW_TRIGGERS_V2']) {
        await setting(a, key, '0');
        expect((await a.request(`/forms/${form}`, { token: null })).status, key).toBe(404);
        await setting(a, key, '1');
      }
      expect((await a.request(`/forms/${form}`, { token: null })).status).toBe(200);

      for (const [key, id] of [['ACC_WORKFLOW_CRON', cron], ['ACC_WORKFLOW_MINUTE_SCHEDULES', minutes], ['ACC_WORKFLOW_TRIGGERS_V2', cron]] as const) {
        await setting(a, key, '0');
        due(a, id);
        await a.services.schedules.tick(env);
        expect(lastOutcome(a, id), key).toBe('skipped-off');
        expect(a.services.schedules.store.get(id)!.runs[0]!.summary).toContain(`${key}=0`);
        await setting(a, key, '1');
      }
      await setting(a, 'ACC_WORKFLOW_CRON', '0');
      expect((await schedule(a, p, { kind: 'cron', expr: '0 10 * * *' })).body.error).toMatch(/ACC_WORKFLOW_CRON=0/);
      // A stopped schedule can still be turned off.
      expect((await a.json(`/api/schedules/${cron}`, { method: 'PATCH', body: { enabled: false } })).status).toBe(200);
      await setting(a, 'ACC_WORKFLOW_CRON', '1');
      due(a, minutes);
      await a.services.schedules.tick(env);
      expect(lastOutcome(a, minutes)).not.toBe('skipped-off');
    } finally { await a.services.databases.close(); }
  }, 120_000);

  it('turning a kill switch back on is a risky change: it needs the confirm', async () => {
    const a = app();
    try {
      expect((await a.json('/api/settings/ACC_WORKFLOW_WEBHOOKS', { method: 'PUT', body: { value: '0' } })).status).toBe(200);
      expect(a.config.workflowWebhooks).toBe(false);
      expect((await a.json('/api/settings/ACC_WORKFLOW_WEBHOOKS', { method: 'PUT', body: { value: '1' } })).status).toBe(409);
      expect(a.config.workflowWebhooks).toBe(false);
    } finally { await a.services.databases.close(); }
  }, 60_000);
});
