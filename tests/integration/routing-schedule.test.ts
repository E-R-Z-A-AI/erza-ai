import { describe, expect, it } from 'vitest';
import type { Project, SchedulesResponse } from '../../contracts/api.ts';
import { scheduleEnv } from '../../server/src/app.ts';
import { makeApp, waitFor, type TestApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';
import { FULL } from '../support/routing.ts';

const run = async (ctx: { emit: (e: never) => void }) => {
  ctx.emit({ kind: 'init', providerSessionId: 'p', model: 'scripted' } as never);
  ctx.emit({ kind: 'text', text: 'ok' } as never);
  ctx.emit({ kind: 'result', ok: true, subtype: 'success', turns: 1, text: 'done' } as never);
};
const MODES = [{ value: 'default', label: 'Default', note: '' }, { value: 'read-only', label: 'Read only', note: '' }];

async function setup() {
  const app = makeApp({}, [scriptedProvider('claude', run as never, { modes: MODES })]);
  app.services.routerDeps.choices = async () => FULL;
  const p = (await app.json<{ project: Project }>('/api/projects', { method: 'POST', body: { name: 'Nightly' } })).body.project;
  const create = async (body: Record<string, unknown> = {}) => (await app.json<SchedulesResponse>('/api/schedules', { method: 'POST', body: { projectId: p.id, title: 'Summary', prompt: 'summarize yesterday', providerId: 'claude', mode: 'read-only', cadence: { kind: 'daily', at: '09:00' }, ...body } })).body.schedules.at(-1)!;
  return { app, p, create, env: scheduleEnv(app.services) };
}

const trusted = async (t: Awaited<ReturnType<typeof setup>>, id: string) => {
  expect((await t.app.json(`/api/schedules/${id}/run`, { method: 'POST' })).status).toBe(202);
  const s = t.app.services.schedules.store.require(id);
  await waitFor(async () => !t.app.sessions.isActive(s.active!.sessionId!));
  await t.app.services.schedules.tick(t.env);
  return t.app.services.schedules.store.require(id);
};

describe('a schedule that lets routing pick its model', () => {
  it('needs a new passed manual run when auto-model is turned on, and then runs on a model of the same runtime', async () => {
    const t = await setup();
    const s = await t.create();
    const kept = await trusted(t, s.id);
    expect(kept.trust).not.toBeNull();
    const before = new Set(t.app.sessions.list().map((x) => x.id));
    const patched = await t.app.json<SchedulesResponse & { error?: string }>(`/api/schedules/${s.id}`, { method: 'PATCH', body: { executor: 'auto-model' } });
    expect(patched.status).toBe(200);
    expect(t.app.services.schedules.store.require(s.id).trust).toBeNull();
    await trusted(t, s.id);
    const ran = t.app.sessions.list().find((x) => x.scheduleId === s.id && !before.has(x.id))!;
    const record = t.app.sessions.get(ran.id)!;
    expect(record.provider).toBe('claude');
    expect(record.mode).toBe('read-only');
    expect(record.routing).toMatchObject({ source: 'schedule', tier: 'light', kind: 'summary' });
    expect(record.model).toBe('claude-haiku-5-5');
  }, 60_000);

  it('rejects an executor that is neither', async () => {
    const t = await setup();
    const s = await t.create();
    expect((await t.app.json(`/api/schedules/${s.id}`, { method: 'PATCH', body: { executor: 'whatever' } })).status).toBe(400);
  });
});

export type { TestApp };
