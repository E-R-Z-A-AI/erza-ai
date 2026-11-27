import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, SchedulesResponse } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { makeApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const T0 = new Date('2026-11-09T06:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0); });
afterEach(() => { vi.useRealTimers(); });

describe('schedules after shutdown began', () => {
  it('start nothing, even when a run is due', async () => {
    const app = makeApp({}, [scriptedProvider('claude', async (ctx) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, text: 'done' }); }, { modes: [{ value: 'default', label: 'Default', note: '' }, { value: 'plan', label: 'Plan', note: '' }] })]);
    const project = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Notes' } })).body.project;
    const env = scheduleEnv(app.services);
    const res = await app.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { projectId: project.id, title: 'Brief', prompt: 'summarise', providerId: 'claude', cadence: { kind: 'interval', hours: 4 } } });
    const created = res.body.schedules.at(-1)!;
    await app.json(`/api/schedules/${created.id}/run`, { method: 'POST' });
    for (let i = 0; i < 500 && app.sessions.list().some((s) => app.sessions.isActive(s.id)); i++) await new Promise((r) => setTimeout(r, 10));
    await app.services.schedules.tick(env);
    await app.json(`/api/schedules/${created.id}`, { method: 'PATCH', body: { enabled: true } });
    const before = app.sessions.list().length;
    vi.setSystemTime(new Date(T0.getTime() + 5 * 3_600_000));
    app.services.schedules.stop();
    await app.services.schedules.tick(env);
    expect(app.sessions.list()).toHaveLength(before);
  });
});
