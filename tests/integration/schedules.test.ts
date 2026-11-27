import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuditResponse, McpConnectionsResponse, Project, ScheduleView, SchedulesResponse, SessionRecord } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import type { ScheduleEnv } from '../../server/src/features/schedules/index.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { stdioFixture, writeClaudeConfig } from '../support/library.ts';
import { scriptedProvider } from '../support/providers.ts';

type Behaviour = 'pass' | 'fail' | 'hang';
const script = { behaviour: 'pass' as Behaviour, seen: [] as TurnContext[], cost: undefined as number | undefined };
const hanging: (() => void)[] = [];
afterAll(() => { for (const release of hanging.splice(0)) release(); });

const run = async (ctx: TurnContext) => {
  script.seen.push(ctx);
  ctx.emit({ kind: 'init', providerSessionId: `p-${script.seen.length}`, model: 'scripted' });
  if (script.behaviour === 'fail') throw new Error('the scripted runtime broke');
  if (script.behaviour === 'hang') {
    await new Promise<void>((resolve) => { hanging.push(resolve); ctx.signal.addEventListener('abort', () => resolve()); });
    if (ctx.signal.aborted) return;
  }
  ctx.emit({ kind: 'text', text: `draft for: ${ctx.prompt.split('\n').at(-1)}` });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, text: 'the morning draft', ...(script.cost !== undefined ? { costUsd: script.cost } : {}) });
};

const MODES = [{ value: 'default', label: 'Default', note: '' }, { value: 'plan', label: 'Plan', note: '' }, { value: 'read-only', label: 'Read only', note: '' }];
const providers = () => [
  scriptedProvider('claude', run, { modes: MODES, capabilities: { approvals: true, resume: true, cancel: true, hookEvents: false, mcp: true, mcpOnlyProject: true } }),
  scriptedProvider('codex', run, { modes: [MODES[0], MODES[2]] }),
];

const T0 = new Date(2026, 10, 9, 8, 0, 0);
const at = (hours: number, minutes = 0) => new Date(T0.getTime() + hours * 3_600_000 + minutes * 60_000);

beforeEach(() => {
  script.behaviour = 'pass';
  script.seen = [];
  script.cost = undefined;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => { vi.useRealTimers(); for (const release of hanging.splice(0)) release(); });

interface Ctx { app: TestApp; env: ScheduleEnv; projectId: string }

async function setup(env: Record<string, string> = {}, dataDir?: string): Promise<Ctx> {
  const app = makeApp(env, providers(), dataDir);
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Morning notes' } })).body.project;
  return { app, env: scheduleEnv(app.services), projectId: project.id };
}

const list = async (app: TestApp) => (await app.json<SchedulesResponse>('/api/schedules')).body;
const one = async (app: TestApp, id: string) => (await list(app)).schedules.find((s) => s.id === id) as ScheduleView;
const create = async (c: Ctx, body: Record<string, unknown> = {}) => {
  const r = await c.app.json<SchedulesResponse & { error?: string }>('/api/schedules', { method: 'POST', body: { projectId: c.projectId, title: 'Daily brief', prompt: 'summarise yesterday', providerId: 'claude', cadence: { kind: 'daily', at: '09:00' }, ...body } });
  return { status: r.status, body: r.body, schedule: r.body.schedules?.at(-1) as ScheduleView };
};
const patch = (c: Ctx, id: string, body: Record<string, unknown>) => c.app.json<SchedulesResponse & { error?: string }>(`/api/schedules/${id}`, { method: 'PATCH', body });
const session = (c: Ctx, id: string) => c.app.sessions.get(id) as SessionRecord;
const settled = async (c: Ctx, id: string) => {
  for (let i = 0; i < 500 && c.app.sessions.isActive(id); i++) await new Promise((r) => setTimeout(r, 10));
  expect(c.app.sessions.isActive(id)).toBe(false);
  return session(c, id);
};
const sessionsOf = (c: Ctx, scheduleId: string) => c.app.sessions.list().filter((s) => s.scheduleId === scheduleId);
const audit = async (app: TestApp, area: string) => (await app.json<AuditResponse>(`/api/audit?area=${area}&limit=500`)).body.rows;

// Run now, let it pass, and let the next tick record it: the schedule may then be turned on.
async function trust(c: Ctx, id: string): Promise<void> {
  expect((await c.app.json(`/api/schedules/${id}/run`, { method: 'POST' })).status).toBe(202);
  const s = c.app.services.schedules.store.require(id);
  await settled(c, s.active!.sessionId!);
  await c.app.services.schedules.tick(c.env);
  expect((await one(c.app, id)).trust).not.toBeNull();
}

async function enabled(c: Ctx, body: Record<string, unknown> = {}): Promise<ScheduleView> {
  const { schedule } = await create(c, body);
  await trust(c, schedule.id);
  expect((await patch(c, schedule.id, { enabled: true })).status).toBe(200);
  return one(c.app, schedule.id);
}

describe('schedule input', () => {
  it('accepts only modes that change nothing, and offers the most restrictive first', async () => {
    const c = await setup();
    const providers = (await list(c.app)).providers;
    expect(providers).toEqual([{ id: 'claude', modes: ['plan', 'read-only'], defaultMode: 'plan', writing: [] }, { id: 'codex', modes: ['read-only'], defaultMode: 'read-only', writing: [] }]);
    expect((await create(c)).schedule).toMatchObject({ mode: 'plan', enabled: false, trust: null, connections: [], nextDue: null });
    expect((await create(c, { providerId: 'codex' })).schedule.mode).toBe('read-only');
    const writing = await create(c, { mode: 'default' });
    expect(writing.status).toBe(400);
    expect(writing.body.error).toMatch(/can use: plan, read-only.*ACC_EXECUTOR_SANDBOX=docker/);
    expect((await create(c, { providerId: 'codex', mode: 'plan' })).status).toBe(400);
  });

  it('offers a writing mode only for the runtime the executor serves, with its sandbox set, and checks the sandbox before such a run', async () => {
    const executorOn = { ACC_EXECUTOR_UNATTENDED: '1', ACC_EXECUTOR_SANDBOX: 'docker', ACC_EXECUTOR_SANDBOX_DOCKER: path.join(tempDir('no-docker'), 'docker-not-here') };
    expect((await list((await setup({ ACC_EXECUTOR_UNATTENDED: '1' })).app)).providers[0].writing).toEqual([]);
    const c = await setup(executorOn);
    expect((await list(c.app)).providers).toEqual([{ id: 'claude', modes: ['plan', 'read-only', 'default'], defaultMode: 'plan', writing: ['default'] }, { id: 'codex', modes: ['read-only'], defaultMode: 'read-only', writing: [] }]);
    expect((await create(c, { providerId: 'codex', mode: 'default' })).status).toBe(400);
    const { schedule } = await create(c, { mode: 'default' });
    expect(schedule.mode).toBe('default');
    expect((await c.app.json(`/api/schedules/${schedule.id}/run`, { method: 'POST' })).status).toBe(202);
    await c.app.services.schedules.tick(c.env);
    const ran = await one(c.app, schedule.id);
    expect(ran.runs[0]).toMatchObject({ outcome: 'failed', sessionId: null });
    expect(ran.runs[0].summary).toMatch(/This run writes, and the executor's sandbox cannot run now/);
    expect(ran.trust).toBeNull();
    expect(script.seen).toHaveLength(0);

    await c.app.services.schedules.runNow(schedule.id, { ...c.env, sandboxProblem: async () => null });
    const started = c.app.services.schedules.store.require(schedule.id).active!.sessionId!;
    expect(session(c, started)).toMatchObject({ mode: 'default', unattended: true, scheduleId: schedule.id });
    await settled(c, started);
    expect(script.seen.at(-1)!.mcpServers.map((s) => s.name)).toContain('erza-executor');
  });

  it('refuses a bad cadence, an unknown project or runtime, and a schedule that starts turned on', async () => {
    const c = await setup();
    expect((await create(c, { cadence: { kind: 'daily', at: '25:00' } })).status).toBe(400);
    expect((await create(c, { cadence: { kind: 'daily', at: '09:00', days: [] } })).status).toBe(400);
    expect((await create(c, { cadence: { kind: 'interval', hours: 0 } })).status).toBe(400);
    expect((await create(c, { cadence: { kind: 'interval', hours: c.app.config.scheduleMaxIntervalHours + 1 } })).status).toBe(400);
    expect((await create(c, { projectId: 'nope' })).status).toBe(404);
    expect((await create(c, { providerId: 'nope' })).status).toBe(400);
    expect((await create(c, { title: '  ' })).status).toBe(400);
    const on = await create(c, { enabled: true });
    expect(on.status).toBe(409);
    expect(on.body.error).toMatch(/starts turned off/);
    expect((await list(c.app)).schedules).toEqual([]);
  });
});

describe('trust', () => {
  it('needs a passed manual run before it may be turned on', async () => {
    const c = await setup();
    const { schedule } = await create(c);
    const refused = await patch(c, schedule.id, { enabled: true });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/Run now/);

    await trust(c, schedule.id);
    const trusted = await one(c.app, schedule.id);
    expect(trusted.runs[0]).toMatchObject({ outcome: 'passed', summary: 'the morning draft' });
    expect(trusted.trust?.sessionId).toBe(trusted.runs[0].sessionId);
    const on = (await patch(c, schedule.id, { enabled: true })).body.schedules[0];
    expect(on).toMatchObject({ enabled: true, nextDue: new Date(2026, 10, 9, 9, 0).toISOString() });

    // The title is not vouched for; renaming keeps it on.
    expect((await patch(c, schedule.id, { title: 'Renamed brief' })).body.schedules[0]).toMatchObject({ enabled: true, trust: { sessionId: trusted.trust!.sessionId } });
  });

  it.each([
    ['prompt', { prompt: 'something else' }],
    ['runtime', { providerId: 'codex' }],
    ['mode', { mode: 'read-only' }],
  ])('editing the %s clears trust and turns it off', async (_what, edit) => {
    const c = await setup();
    const s = await enabled(c);
    const after = (await patch(c, s.id, edit)).body.schedules[0];
    expect(after).toMatchObject({ enabled: false, trust: null });
    expect((await patch(c, s.id, { enabled: true })).status).toBe(409);
    expect((await audit(c.app, 'schedules')).map((r) => `${r.action}:${r.outcome}`)).toEqual(expect.arrayContaining(['schedule edited:trust cleared', 'schedule disabled:needs a manual run']));
  });

  it('moving it to another project clears trust and its connections', async () => {
    const c = await setup();
    const other = (await c.app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Other' } })).body.project;
    const s = await enabled(c);
    expect((await patch(c, s.id, { projectId: other.id })).body.schedules[0]).toMatchObject({ projectId: other.id, enabled: false, trust: null, connections: [] });
  });

  it('a manual run during which the schedule was edited earns no trust', async () => {
    const c = await setup();
    const { schedule } = await create(c);
    script.behaviour = 'hang';
    await c.app.json(`/api/schedules/${schedule.id}/run`, { method: 'POST' });
    const sessionId = c.app.services.schedules.store.require(schedule.id).active!.sessionId!;
    expect((await one(c.app, schedule.id)).running?.sessionId).toBe(sessionId);
    expect((await c.app.json(`/api/schedules/${schedule.id}/run`, { method: 'POST' })).status).toBe(409);
    await patch(c, schedule.id, { prompt: 'edited while it ran' });
    // The runtime starts after the restore point is taken, so the run may not be hanging yet.
    for (let i = 0; i < 500 && !hanging.length; i++) await new Promise((r) => setTimeout(r, 10));
    for (const release of hanging.splice(0)) release();
    expect((await settled(c, sessionId)).status).toBe('completed');
    await c.app.services.schedules.tick(c.env);
    const after = await one(c.app, schedule.id);
    expect(after.runs[0]).toMatchObject({ outcome: 'passed', sessionId });
    expect(after.trust).toBeNull();
  });
});

describe('the runner', () => {
  it('starts an on-time run as an unattended session the app started', async () => {
    const c = await setup();
    const s = await enabled(c);
    vi.setSystemTime(at(1, 0.5));
    await c.app.services.schedules.tick(c.env);
    const started = sessionsOf(c, s.id).find((r) => r.id !== s.trust!.sessionId)!;
    expect(started).toMatchObject({ title: 'Scheduled: Daily brief', unattended: true, scheduleId: s.id, mode: 'plan' });
    const record = await settled(c, started.id);
    expect(record.status).toBe('completed');
    const startedRow = (await audit(c.app, 'sessions')).find((r) => r.sessionId === started.id && r.action === 'session started');
    expect(startedRow).toMatchObject({ actor: 'app' });
    const runRow = (await audit(c.app, 'schedules')).find((r) => r.sessionId === started.id && r.action === 'run started');
    expect(runRow).toMatchObject({ actor: 'app', outcome: 'on schedule' });

    // Nothing more is owed until the next slot.
    await c.app.services.schedules.tick(c.env);
    expect((await one(c.app, s.id)).runs[0]).toMatchObject({ outcome: 'passed', sessionId: started.id });
    expect(sessionsOf(c, s.id)).toHaveLength(2);
  });

  it('records what each run cost, and starts no scheduled run once the day\'s spend reaches the cap; Run now still works', async () => {
    const c = await setup({ ACC_SCHEDULE_BUDGET_USD_PER_DAY: '3' });
    script.cost = 2;
    const s = await enabled(c, { cadence: { kind: 'interval', hours: 1 } });
    expect((await one(c.app, s.id)).runs[0]).toMatchObject({ outcome: 'passed', costUsd: 2 });
    vi.setSystemTime(at(1, 1));
    await c.app.services.schedules.tick(c.env);
    await settled(c, (await one(c.app, s.id)).running!.sessionId!);
    await c.app.services.schedules.tick(c.env);
    expect(sessionsOf(c, s.id)).toHaveLength(2);
    vi.setSystemTime(at(2, 1));
    await c.app.services.schedules.tick(c.env);
    expect(sessionsOf(c, s.id)).toHaveLength(2);
    const skipped = (await one(c.app, s.id)).runs[0];
    expect(skipped).toMatchObject({ outcome: 'limited', sessionId: null });
    expect(skipped.summary).toMatch(/spent \$4\.00 in the last 24 hours.*\$3 a day/);
    expect((await c.app.json(`/api/schedules/${s.id}/run`, { method: 'POST' })).status).toBe(202);
    expect(sessionsOf(c, s.id)).toHaveLength(3);
  });

  it('runs a recent miss once and logs the slots it skipped', async () => {
    const c = await setup();
    const s = await enabled(c, { cadence: { kind: 'interval', hours: 1 } });
    vi.setSystemTime(at(3, 30));
    await c.app.services.schedules.tick(c.env);
    expect(sessionsOf(c, s.id)).toHaveLength(2);
    const view = await one(c.app, s.id);
    expect(view.runs[0]).toMatchObject({ outcome: 'missed', summary: '2 runs were missed while the app was not running.' });
    expect(view.running).not.toBeNull();
    await settled(c, view.running!.sessionId!);
    await c.app.services.schedules.tick(c.env);
    expect(sessionsOf(c, s.id)).toHaveLength(2);
  });

  it('records an old miss as missed and starts nothing', async () => {
    const c = await setup();
    const s = await enabled(c);
    vi.setSystemTime(at(4));
    await c.app.services.schedules.tick(c.env);
    expect(sessionsOf(c, s.id)).toHaveLength(1);
    expect((await one(c.app, s.id)).runs[0]).toMatchObject({ outcome: 'missed', sessionId: null, summary: 'A run was missed while the app was not running.' });
    await c.app.services.schedules.tick(c.env);
    expect((await one(c.app, s.id)).runs.filter((r) => r.outcome === 'missed')).toHaveLength(1);
  });

  it('skips a slot while the previous run is still going', async () => {
    const c = await setup();
    const s = await enabled(c, { cadence: { kind: 'interval', hours: 1 } });
    script.behaviour = 'hang';
    vi.setSystemTime(at(1, 1));
    await c.app.services.schedules.tick(c.env);
    vi.setSystemTime(at(2, 1));
    await c.app.services.schedules.tick(c.env);
    expect((await one(c.app, s.id)).runs[0]).toMatchObject({ outcome: 'skipped-busy', summary: 'Skipped: the previous run was still going.' });
    expect(sessionsOf(c, s.id)).toHaveLength(2);
  });

  it('waits for a free run slot, and gives up once the catch-up window has passed', async () => {
    const c = await setup({ ACC_SCHEDULE_CONCURRENCY: '1' });
    const busy = await enabled(c, { title: 'A busy one' });
    const waiting = await enabled(c, { title: 'B waiting one' });
    script.behaviour = 'hang';
    vi.setSystemTime(at(1, 1));
    await c.app.services.schedules.tick(c.env);
    expect((await one(c.app, busy.id)).running).not.toBeNull();
    expect((await one(c.app, waiting.id)).runs).toHaveLength(1);
    expect(sessionsOf(c, waiting.id)).toHaveLength(1);
    expect(new Date((await one(c.app, waiting.id)).nextDue!).getTime()).toBeLessThan(Date.now());

    vi.setSystemTime(at(3, 30));
    await c.app.services.schedules.tick(c.env);
    expect((await one(c.app, waiting.id)).runs[0]).toMatchObject({ outcome: 'missed', summary: 'Skipped: no free run slot in time.' });
    expect(sessionsOf(c, waiting.id)).toHaveLength(1);
  });

  it('turns itself off after the fifth failure in a row and says why', async () => {
    const c = await setup();
    const s = await enabled(c, { cadence: { kind: 'interval', hours: 1 } });
    script.behaviour = 'fail';
    const limit = c.app.config.scheduleFailureLimit;
    expect(limit).toBe(5);
    for (let i = 1; i <= limit; i++) {
      vi.setSystemTime(at(i, 1));
      await c.app.services.schedules.tick(c.env);
      const active = c.app.services.schedules.store.require(s.id).active;
      expect(active).not.toBeNull();
      await settled(c, active!.sessionId!);
      vi.setSystemTime(at(i, 2));
      await c.app.services.schedules.tick(c.env);
      expect((await one(c.app, s.id)).enabled).toBe(i < limit);
    }
    const off = await one(c.app, s.id);
    expect(off).toMatchObject({ enabled: false, consecutiveFailures: 5, disabledReason: expect.stringMatching(/^5 runs failed in a row\. The last one said: .*the scripted runtime broke$/) });
    expect(off.runs.slice(0, 5).every((r) => r.outcome === 'failed')).toBe(true);
    expect((await audit(c.app, 'schedules')).some((r) => r.action === 'schedule disabled' && r.outcome === 'failed repeatedly')).toBe(true);
    expect(c.app.services.schedules.attention(c.app.registry)).toEqual([expect.objectContaining({ area: 'schedule', text: expect.stringContaining('5 runs failed in a row') })]);

    // Turning it back on starts the count again; trust from the manual run still holds.
    expect((await patch(c, s.id, { enabled: true })).body.schedules[0]).toMatchObject({ enabled: true, consecutiveFailures: 0 });
  });

  it('logs a run that a restart cut short', async () => {
    const data = tempDir('sched-restart');
    const c = await setup({}, data);
    const s = await enabled(c, { cadence: { kind: 'interval', hours: 1 } });
    script.behaviour = 'hang';
    vi.setSystemTime(at(1, 1));
    await c.app.services.schedules.tick(c.env);
    const sessionId = c.app.services.schedules.store.require(s.id).active!.sessionId!;

    const again = makeApp({}, providers(), data);
    const env = scheduleEnv(again.services);
    expect(again.services.schedules.store.require(s.id).active?.sessionId).toBe(sessionId);
    await again.services.schedules.tick(env);
    const after = again.services.schedules.store.require(s.id);
    expect(after.active).toBeNull();
    expect(after.runs[0]).toMatchObject({ sessionId, outcome: 'cancelled', summary: 'The app stopped while the session ran.' });
    expect(after.enabled).toBe(true);
  });

  it('a schedule deleted while the tick awaits another does not stop the tick', async () => {
    const c = await setup();
    const first = await enabled(c, { title: 'First' });
    const second = await enabled(c, { title: 'Second' });
    let deletes = 0;
    const env: ScheduleEnv = {
      ...c.env,
      extras: async (project, provider, choice) => {
        if (!deletes++) expect((await c.app.json(`/api/schedules/${first.id}`, { method: 'DELETE' })).status).toBe(200);
        return c.env.extras(project, provider, choice);
      },
    };
    vi.setSystemTime(at(1, 1));
    await c.app.services.schedules.tick(env);
    expect(sessionsOf(c, first.id)).toHaveLength(1);
    expect(sessionsOf(c, second.id)).toHaveLength(2);
    expect((await list(c.app)).schedules.map((s) => s.id)).toEqual([second.id]);
  });

  it('removing a project deletes its schedules', async () => {
    const c = await setup();
    await create(c);
    await create(c, { title: 'Weekly' });
    expect((await c.app.json(`/api/projects/${c.projectId}`, { method: 'DELETE' })).status).toBe(200);
    expect((await list(c.app)).schedules).toEqual([]);
    expect((await audit(c.app, 'schedules')).filter((r) => r.action === 'schedule deleted' && r.outcome === 'project removed')).toHaveLength(2);
  });

  it('hands a run only the chosen connections and none of the runtime own', async () => {
    const claudeConfig = path.join(tempDir('sched-mcp'), 'claude.json');
    writeClaudeConfig(claudeConfig, { alpha: stdioFixture('alpha'), beta: stdioFixture('beta') });
    const c = await setup({ ACC_CLAUDE_CONFIG: claudeConfig });
    const connections = (await c.app.json<McpConnectionsResponse>('/api/mcp/connections')).body.connections;
    const id = (name: string) => connections.find((x) => x.name === name)!.id;
    for (const name of ['alpha', 'beta']) expect((await c.app.json(`/api/projects/${c.projectId}/mcp/${id(name)}`, { method: 'PUT', body: { enabled: true } })).status).toBe(200);
    expect((await c.app.json(`/api/projects/${c.projectId}`, { method: 'PATCH', body: { confirmDangerous: true, keepRuntimeMcp: true } })).status).toBe(200);

    const foreign = await create(c, { connections: ['not-enabled'] });
    expect(foreign.status).toBe(400);
    expect((await create(c, { connections: [id('alpha'), id('alpha')] })).status).toBe(400);
    const { schedule } = await create(c, { connections: [id('alpha')] });
    await trust(c, schedule.id);
    const ctx = script.seen.at(-1)!;
    expect(ctx.mcpServers.map((m) => m.name)).toEqual(['alpha']);
    expect(ctx.keepRuntimeMcp).toBeUndefined();
    expect(session(c, (await one(c.app, schedule.id)).trust!.sessionId).capabilities).toMatchObject({ runtimeMcp: false, mcp: [{ id: id('alpha') }] });

    // An attended session of the same project still gets both and keeps the runtime's own.
    const attended = (await c.app.json<{ session: SessionRecord }>('/api/sessions', { method: 'POST', body: { projectId: c.projectId, provider: 'claude', prompt: 'by hand' } })).body.session;
    await settled(c, attended.id);
    expect(script.seen.at(-1)!.mcpServers.map((m) => m.name).sort()).toEqual(['alpha', 'beta']);
    expect(script.seen.at(-1)!.keepRuntimeMcp).toBe(true);
  });

  it('audits create, edit, enable, disable, delete and each run', async () => {
    const c = await setup();
    const s = await enabled(c);
    await patch(c, s.id, { title: 'Renamed' });
    await patch(c, s.id, { enabled: false });
    await c.app.json(`/api/schedules/${s.id}`, { method: 'DELETE' });
    const rows = (await audit(c.app, 'schedules')).filter((r) => r.projectId === c.projectId);
    const actions = rows.map((r) => `${r.action}:${r.outcome}`);
    for (const expected of ['schedule created:created', 'run started:run now', 'run finished:passed', 'schedule enabled:enabled', 'schedule edited:edited', 'schedule disabled:paused', 'schedule deleted:deleted']) expect(actions).toContain(expected);
    expect(rows.find((r) => r.action === 'run started')?.actor).toBe('person');
    expect(rows.find((r) => r.action === 'schedule created')?.actor).toBe('person');
  });
});
