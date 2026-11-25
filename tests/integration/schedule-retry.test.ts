import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, ScheduleView, SchedulesResponse, SessionRecord } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import type { ScheduleEnv } from '../../server/src/features/schedules/index.ts';
import { classifyFailure } from '../../server/src/features/schedules/retry.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

// Each run takes the next way to end: pass, throw this message before any work, 'worked:' to throw after a reply, or 'limit:' to stop at its ceiling.
const plan: string[] = [];
const run = async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'p', model: 'scripted' });
  const next = plan.shift() ?? 'pass';
  if (next.startsWith('worked:')) { ctx.emit({ kind: 'text', text: 'looked at the notes' }); throw new Error(next.slice(7)); }
  if (next.startsWith('limit:')) { ctx.emit({ kind: 'result', ok: false, subtype: 'error_max_turns', limit: 'turns', text: next.slice(6) }); return; }
  if (next !== 'pass') throw new Error(next);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, text: 'the morning draft' });
};
const MODES = [{ value: 'default', label: 'Default', note: '' }, { value: 'plan', label: 'Plan', note: '' }];

const T0 = new Date('2026-11-09T06:00:00.000Z');
const at = (hours: number, minutes = 0) => new Date(T0.getTime() + hours * 3_600_000 + minutes * 60_000);
beforeEach(() => { plan.length = 0; vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0); });
afterEach(() => { vi.useRealTimers(); });

interface Ctx { app: TestApp; env: ScheduleEnv; projectId: string }
async function setup(env: Record<string, string> = {}): Promise<Ctx> {
  const app = makeApp(env, [scriptedProvider('claude', run, { modes: MODES })]);
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Notes' } })).body.project;
  return { app, env: scheduleEnv(app.services), projectId: project.id };
}
const list = async (c: Ctx) => (await c.app.json<SchedulesResponse>('/api/schedules')).body;
const one = async (c: Ctx, id: string) => (await list(c)).schedules.find((s) => s.id === id) as ScheduleView;
const book = (c: Ctx) => c.app.services.schedules.store;
const settled = async (c: Ctx, id: string) => {
  for (let i = 0; i < 500 && c.app.sessions.isActive(id); i++) await new Promise((r) => setTimeout(r, 10));
  return c.app.sessions.get(id) as SessionRecord;
};
// One tick that starts what is owed, then the tick that records how it ended.
async function step(c: Ctx, id: string, when: Date): Promise<ScheduleView> {
  vi.setSystemTime(when);
  await c.app.services.schedules.tick(c.env);
  const active = book(c).require(id).active;
  if (active?.sessionId) await settled(c, active.sessionId);
  await c.app.services.schedules.tick(c.env);
  return one(c, id);
}
async function enabled(c: Ctx, body: Record<string, unknown> = {}): Promise<ScheduleView> {
  const created = (await c.app.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { projectId: c.projectId, title: 'Brief', prompt: 'summarise', providerId: 'claude', cadence: { kind: 'interval', hours: 4 }, ...body } })).body.schedules.at(-1)!;
  expect((await c.app.json(`/api/schedules/${created.id}/run`, { method: 'POST' })).status).toBe(202);
  await settled(c, book(c).require(created.id).active!.sessionId!);
  await c.app.services.schedules.tick(c.env);
  expect((await c.app.json(`/api/schedules/${created.id}`, { method: 'PATCH', body: { enabled: true } })).status).toBe(200);
  return one(c, created.id);
}

describe('a scheduled run that fails on a blip', () => {
  it('is tried again after each wait, not counted as a failure, and says so in the run history', async () => {
    const c = await setup({ ACC_SCHEDULE_RETRY_MINUTES: '5,15' });
    const s = await enabled(c);
    plan.push('getaddrinfo ENOTFOUND api.example.com', 'read ECONNRESET', 'pass');
    let v = await step(c, s.id, at(4));
    expect(v.runs[0]).toMatchObject({ outcome: 'failed', retryAt: at(4, 5).toISOString() });
    expect(v.runs[0].retry).toBeUndefined();
    expect(v).toMatchObject({ consecutiveFailures: 0, nextDue: at(4, 5).toISOString() });

    v = await step(c, s.id, at(4, 5));
    expect(v.runs[0]).toMatchObject({ outcome: 'failed', retry: { attempt: 1, of: 2, reason: 'a name lookup (DNS) error' }, retryAt: at(4, 20).toISOString() });
    expect(v.consecutiveFailures).toBe(0);

    v = await step(c, s.id, at(4, 20));
    expect(v.runs[0]).toMatchObject({ outcome: 'passed', retry: { attempt: 2, of: 2, reason: 'a connection error' } });
    expect(v.runs[0].retryAt).toBeUndefined();
    expect(v).toMatchObject({ consecutiveFailures: 0, nextDue: at(8).toISOString() });
    const actions = c.app.services.audit.snapshot({ area: 'schedules' }).rows.map((r) => r.outcome);
    expect(actions.filter((o) => o === 'trying again')).toHaveLength(2);
  });

  it('counts once when every try fails, and never tries past the next slot', async () => {
    const c = await setup({ ACC_SCHEDULE_RETRY_MINUTES: '5,300' });
    const s = await enabled(c);
    plan.push('ECONNRESET', 'ECONNRESET');
    expect((await step(c, s.id, at(4))).consecutiveFailures).toBe(0);
    const v = await step(c, s.id, at(4, 5));
    expect(v.runs[0]).toMatchObject({ outcome: 'failed', retry: { attempt: 1, of: 2 } });
    expect(v.runs[0].retryAt).toBeUndefined();
    expect(v.consecutiveFailures).toBe(1);
  });

  it('lets the next scheduled run take the place of a try that never happened, without counting it', async () => {
    const c = await setup({ ACC_SCHEDULE_RETRY_MINUTES: '5,15' });
    const s = await enabled(c);
    plan.push('ECONNRESET');
    expect((await step(c, s.id, at(4))).runs[0].retryAt).toBe(at(4, 5).toISOString());
    const v = await step(c, s.id, at(8));
    expect(v.runs[0]).toMatchObject({ outcome: 'passed', retry: { attempt: 1, of: 2, reason: 'a connection error' } });
    expect(v.runs.some((r) => r.outcome === 'missed')).toBe(false);
    expect(v.consecutiveFailures).toBe(0);
  });

  it('keeps the try it owes while every run slot is taken, then runs it as that try', async () => {
    const c = await setup({ ACC_SCHEDULE_RETRY_MINUTES: '5,15' });
    const s = await enabled(c);
    plan.push('ECONNRESET');
    await step(c, s.id, at(4));
    const slots = c.app.config.scheduleConcurrency;
    c.app.config.scheduleConcurrency = 0;
    vi.setSystemTime(at(8));
    await c.app.services.schedules.tick(c.env);
    expect(book(c).require(s.id).retry).toMatchObject({ attempt: 1 });
    c.app.config.scheduleConcurrency = slots;
    expect((await step(c, s.id, at(8, 1))).runs[0]).toMatchObject({ outcome: 'passed', retry: { attempt: 1, of: 2 } });
  });

  it('still runs the others when one schedule cannot be read', async () => {
    const c = await setup();
    const bad = await enabled(c, { cadence: { kind: 'daily', at: '09:00' } });
    const good = await enabled(c, { title: 'Second' });
    book(c).update(bad.id, { timeZone: 'Nowhere/Nope' });
    vi.setSystemTime(at(4));
    await c.app.services.schedules.tick(c.env);
    expect(book(c).require(good.id).active).toBeTruthy();
    await settled(c, book(c).require(good.id).active!.sessionId!);
  });

  it('reads a passing rate limit or outage as worth another try, and a plan limit as not', () => {
    for (const text of ['Rate limit reached for requests. Please try again in 20s.', 'API Error: 503 upstream connect error', 'Overloaded, try again at a later time', 'status code 429'])
      expect(classifyFailure(text)?.kind, text).toBe('transient');
    for (const text of ['5-hour limit reached ∙ resets 3pm', "You've reached your weekly limit", 'Claude AI usage limit reached|1794300000', 'You exceeded your current quota'])
      expect(classifyFailure(text)?.kind, text).toBe('limit');
    for (const text of ['wrote 500 lines then stopped', 'exit code 1 after 429 files']) expect(classifyFailure(text), text).toBeNull();
  });

  it('never tries again after a usage limit, after the agent began, after its own ceiling, or for a manual run', async () => {
    const c = await setup();
    const s = await enabled(c);
    plan.push("You've hit your usage limit. Try again at 3:45 PM.");
    let v = await step(c, s.id, at(4));
    expect(v.runs[0].summary).toMatch(/^The provider's usage limit was reached, so it is not tried again \(Try again at 3:45 PM\)\./);
    expect(v.runs[0].retryAt).toBeUndefined();
    // A usage limit stops the run but is not a failure that counts toward turning the schedule off.
    expect(v.runs[0]).toMatchObject({ outcome: 'limited' });
    expect(v.consecutiveFailures).toBe(0);

    plan.push('worked:read ECONNRESET');
    v = await step(c, s.id, at(8));
    expect(v.runs[0].retryAt).toBeUndefined();
    expect(v.consecutiveFailures).toBe(1);

    plan.push('limit:stream disconnected');
    v = await step(c, s.id, at(12));
    expect(v.runs[0]).toMatchObject({ outcome: 'limited' });
    expect(v.runs[0].retryAt).toBeUndefined();

    plan.push('ECONNRESET');
    expect((await c.app.json(`/api/schedules/${s.id}/run`, { method: 'POST' })).status).toBe(202);
    await settled(c, book(c).require(s.id).active!.sessionId!);
    await c.app.services.schedules.tick(c.env);
    expect((await one(c, s.id)).runs[0].retryAt).toBeUndefined();
  });
});

describe('a schedule’s time zone', () => {
  it('takes the machine’s zone by default, runs on its own zone, and refuses an unknown one', async () => {
    const c = await setup();
    const created = (await c.app.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { projectId: c.projectId, title: 'Brief', prompt: 'x', providerId: 'claude', cadence: { kind: 'daily', at: '09:00' } } })).body;
    expect(created.schedules[0].timeZone).toBe(created.machineTimeZone);
    const bad = await c.app.json<{ error: string }>(`/api/schedules/${created.schedules[0].id}`, { method: 'PATCH', body: { timeZone: 'Mars/Base' } });
    expect(bad.status).toBe(400);
    const s = await enabled(c, { cadence: { kind: 'daily', at: '09:00' }, timeZone: 'Asia/Tokyo' });
    expect(s).toMatchObject({ timeZone: 'Asia/Tokyo', nextDue: '2026-11-10T00:00:00.000Z' });
    const moved = (await c.app.json<SchedulesResponse>(`/api/schedules/${s.id}`, { method: 'PATCH', body: { timeZone: 'America/New_York' } })).body.schedules.find((x) => x.id === s.id)!;
    expect(moved).toMatchObject({ timeZone: 'America/New_York', enabled: true, nextDue: '2026-11-09T14:00:00.000Z' });
  });
});
