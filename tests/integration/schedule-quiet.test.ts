import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, ScheduleView, SchedulesResponse, SessionRecord } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import type { ScheduleEnv } from '../../server/src/features/schedules/index.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

// Each run answers with the next text, or fails with the message after 'fail:'.
const plan: string[] = [];
const run = async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'p', model: 'scripted' });
  const next = plan.shift() ?? 'the morning draft';
  if (next.startsWith('fail:')) throw new Error(next.slice(5));
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, text: next });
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

describe('a schedule set to only tell me when something changed', () => {
  it('logs nothing new for a repeated result or the marker, and reports a change or a failure', async () => {
    const c = await setup({ ACC_SCHEDULE_NOTHING_NEW_MARKER: 'ALL QUIET' });
    const s = await enabled(c, { onlyChanges: true });
    const outcomes: string[] = [];
    const next = async (hours: number, ...answers: string[]) => { plan.push(...answers); const v = await step(c, s.id, at(hours)); outcomes.push(v.runs[0].outcome); return v; };
    await next(4, 'Two new orders');
    await next(8, 'two  NEW orders ');
    await next(12, 'All quiet nothing today');
    await next(16, 'Three new orders');
    await next(20, 'fail:boom');
    await next(24, 'Three new orders');
    expect(outcomes).toEqual(['passed', 'nothing-new', 'nothing-new', 'passed', 'failed', 'nothing-new']);
    expect((await one(c, s.id)).consecutiveFailures).toBe(0);
  });

  it('is off by default, so a repeated result is still reported', async () => {
    const c = await setup();
    const s = await enabled(c);
    plan.push('same', 'same');
    await step(c, s.id, at(4));
    expect((await step(c, s.id, at(8))).runs[0].outcome).toBe('passed');
  });
});
