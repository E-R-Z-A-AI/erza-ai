import { describe, expect, it } from 'vitest';
import type { Project, ScheduleView, SchedulesResponse, SessionRecord } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import type { TurnContext } from '../../server/src/features/sessions/index.ts';
import { makeApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const run = async (ctx: TurnContext) => {
  ctx.emit({ kind: 'init', providerSessionId: 'p', model: 'scripted' });
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, text: 'drift looked at' });
};
const MODES = [{ value: 'default', label: 'Default', note: '' }, { value: 'plan', label: 'Plan', note: '' }];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup() {
  const app = makeApp({ ACC_SCHEDULE_EVENT_DEBOUNCE_MS: '60' }, [scriptedProvider('claude', run, { modes: MODES })]);
  const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Notes' } })).body.project;
  const env = scheduleEnv(app.services);
  const book = app.services.schedules.store;
  const settle = async (id: string) => { for (let i = 0; i < 500 && app.sessions.isActive(id); i++) await sleep(10); return app.sessions.get(id) as SessionRecord; };
  const created = (await app.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { projectId: project.id, title: 'Drift', prompt: 'check drift', providerId: 'claude', event: { name: 'git-head-moved' } } })).body.schedules.at(-1)!;
  await app.json(`/api/schedules/${created.id}/run`, { method: 'POST' });
  await settle(book.require(created.id).active!.sessionId!);
  await app.services.schedules.tick(env);
  await app.json(`/api/schedules/${created.id}`, { method: 'PATCH', body: { enabled: true } });
  const view = async () => (await app.json<SchedulesResponse>('/api/schedules')).body.schedules.find((s) => s.id === created.id) as ScheduleView;
  return { app, env, book, id: created.id, projectId: project.id, settle, view };
}

describe('an event-triggered schedule', () => {
  it('is stored with its event, shows no next time, and a schedule stored without one still runs on its cadence', async () => {
    const c = await setup();
    const v = await c.view();
    expect(v.event).toEqual({ name: 'git-head-moved' });
    expect(v.nextDue).toBeNull();
    c.book.update(c.id, { event: undefined });
    expect((await c.view()).nextDue).not.toBeNull();
  });

  it('runs once for a burst of head moves and records the event on the run', async () => {
    const c = await setup();
    const before = (await c.view()).runs.length;
    const { schedules, events } = c.app.services;
    schedules.start(c.env);
    for (const to of ['b', 'c', 'd']) events.emit({ name: 'git-head-moved', projectId: c.projectId, from: 'a', to });
    await sleep(250);
    await c.settle(c.book.require(c.id).active!.sessionId!);
    await schedules.tick(c.env);
    schedules.stop();
    const v = await c.view();
    expect(v.runs).toHaveLength(before + 1);
    expect(v.runs[0]).toMatchObject({ outcome: 'passed', event: 'git-head-moved a to d' });
  });

  it('ignores an event of another project', async () => {
    const c = await setup();
    const before = (await c.view()).runs.length;
    const { schedules, events } = c.app.services;
    schedules.start(c.env);
    events.emit({ name: 'git-head-moved', projectId: 'other', from: null, to: 'z' });
    await sleep(200);
    schedules.stop();
    expect(c.book.require(c.id).active).toBeNull();
    expect((await c.view()).runs).toHaveLength(before);
  });

  it('refuses an unknown event', async () => {
    const c = await setup();
    expect((await c.app.json(`/api/schedules/${c.id}`, { method: 'PATCH', body: { event: { name: 'nope' } } })).status).toBe(400);
  });
});
