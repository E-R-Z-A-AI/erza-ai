import { describe, expect, it } from 'vitest';
import type { ProjectRecord } from '../../server/src/features/projects/index.ts';
import { cronLatest } from '../../server/src/features/schedules/cadence-cron.ts';
import { scheduleFields } from '../../server/src/features/schedules/input.ts';
import { Scheduler, type ScheduleEnv } from '../../server/src/features/schedules/runner.ts';
import type { ScheduleFields } from '../../server/src/features/schedules/store.ts';
import type { SessionManager } from '../../server/src/features/sessions/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const project = { id: 'p1', name: 'P', path: tempDir('wf-job-project') } as unknown as ProjectRecord;
const sessions = { get: () => undefined, isActive: () => false, activeCount: () => 0, descriptor: () => null } as unknown as SessionManager;

describe('a schedule job that starts a workflow', () => {
  it('hands the job the schedule\'s workflow, and refuses a workflow job with none', async () => {
    const data = tempDir('wf-job');
    const config = loadConfig(isolatedEnv(data));
    const scheduler = new Scheduler(config, new Store(data));
    const env: ScheduleEnv = { registry: { get: () => project }, sessions, extras: async () => ({}) as never, jobs: async (job, _p, schedule) => ({ ok: job === 'workflow', text: `started ${schedule.workflowId}` }) };
    const b = { projectId: 'p1', title: 'Nightly', job: 'workflow', workflowId: 'w-1', cadence: { kind: 'interval', hours: 24 }, timeZone: 'UTC' };
    const fields = scheduleFields(b, config, env);
    expect(fields).toMatchObject({ job: 'workflow', workflowId: 'w-1' });
    expect(() => scheduleFields({ ...b, workflowId: undefined }, config, env)).toThrow(/workflow/);
    const s = scheduler.store.add(fields as ScheduleFields);
    await scheduler.runNow(s.id, env);
    await new Promise((r) => setTimeout(r, 0));
    expect(scheduler.store.get(s.id)?.runs[0]).toMatchObject({ outcome: 'passed', summary: 'started w-1' });
  });

  it('records a run of a switched-off workflow as skipped, not failed, and does not count it as a failure', async () => {
    const data = tempDir('wf-job-off');
    const config = loadConfig(isolatedEnv(data));
    const scheduler = new Scheduler(config, new Store(data));
    const env: ScheduleEnv = { registry: { get: () => project }, sessions, extras: async () => ({}) as never, jobs: async () => ({ ok: false, skipped: true, text: 'Skipped: this workflow is switched off.' }) };
    const fields = scheduleFields({ projectId: 'p1', title: 'Off', job: 'workflow', workflowId: 'w-off', cadence: { kind: 'interval', hours: 24 }, timeZone: 'UTC' }, config, env);
    const s = scheduler.store.add(fields as ScheduleFields);
    await scheduler.runNow(s.id, env);
    await new Promise((r) => setTimeout(r, 0));
    expect(scheduler.store.get(s.id)?.runs[0]).toMatchObject({ outcome: 'skipped-off' });
    expect(scheduler.store.get(s.id)?.consecutiveFailures ?? 0).toBe(0);
  });

  describe('the daily budget', () => {
    const setup = (spend: ((since: string) => Promise<number>) | undefined) => {
      const data = tempDir('wf-job-budget');
      const config = loadConfig({ ...isolatedEnv(data), ACC_SCHEDULE_BUDGET_USD_PER_DAY: '5' });
      const scheduler = new Scheduler(config, new Store(data));
      const started: string[] = [];
      const env: ScheduleEnv = { registry: { get: () => project }, sessions: { ...sessions, list: () => [] } as unknown as SessionManager, extras: async () => ({}) as never, ...(spend ? { workflowSpend: spend } : {}), jobs: async () => { started.push('run'); return { ok: true, text: 'started' }; } };
      const s = scheduler.store.add(scheduleFields({ projectId: 'p1', title: 'Nightly', job: 'workflow', workflowId: 'w-1', cadence: { kind: 'interval', hours: 24 }, timeZone: 'UTC' }, config, env) as ScheduleFields);
      const launch = async (manual: boolean) => { await (scheduler as unknown as { launch: (s: unknown, e: ScheduleEnv, m: boolean) => Promise<void> }).launch(scheduler.store.get(s.id), env, manual); await new Promise((r) => setTimeout(r, 0)); };
      return { scheduler, s, started, launch };
    };

    it('skips a scheduled workflow job at or over the cap, and runs it under', async () => {
      const over = setup(async () => 5);
      await over.launch(false);
      expect(over.started).toEqual([]);
      expect(over.scheduler.store.get(over.s.id)?.runs[0]).toMatchObject({ outcome: 'limited' });
      const under = setup(async () => 4.99);
      await under.launch(false);
      expect(under.started).toEqual(['run']);
    });

    it('skips when the spend lookup throws or is not wired', async () => {
      for (const spend of [async () => { throw new Error('db down'); }, undefined]) {
        const t = setup(spend);
        await t.launch(false);
        expect(t.started).toEqual([]);
        expect(t.scheduler.store.get(t.s.id)?.runs[0]).toMatchObject({ outcome: 'limited' });
      }
    });

    it('lets a manual run through over the cap', async () => {
      const t = setup(async () => 99);
      await t.launch(true);
      expect(t.started).toEqual(['run']);
    });
  });

  it('never fires a cron schedule within the minimum gap of its last slot', async () => {
    const data = tempDir('wf-job-cron-gap');
    const config = loadConfig({ ...isolatedEnv(data), ACC_SCHEDULE_BUDGET_USD_PER_DAY: '5' });
    const scheduler = new Scheduler(config, new Store(data));
    const started: string[] = [];
    const env: ScheduleEnv = { registry: { get: () => project }, sessions: { ...sessions, list: () => [] } as unknown as SessionManager, extras: async () => ({}) as never, workflowSpend: async () => 0, jobs: async () => { started.push('run'); return { ok: true, text: 'started' }; } };
    const expr = '*/10 * * * *';
    const s = scheduler.store.add(scheduleFields({ projectId: 'p1', title: 'Poll', job: 'workflow', workflowId: 'w-1', cadence: { kind: 'cron', expr }, timeZone: 'UTC' }, config, env) as ScheduleFields);
    const slot = cronLatest(expr, new Date(), 'UTC')!;
    scheduler.store.update(s.id, { enabled: true, trust: { at: new Date().toISOString(), sessionId: 'x' }, lastDueAt: new Date(slot.getTime() - 2 * 60_000).toISOString() });
    await scheduler.tick(env);
    expect(started).toEqual([]);
    expect(scheduler.store.get(s.id)).toMatchObject({ lastDueAt: slot.toISOString(), runs: [{ outcome: 'limited' }] });
  });
});
