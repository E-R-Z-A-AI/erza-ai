import { describe, expect, it } from 'vitest';
import type { ProjectRecord } from '../../server/src/features/projects/index.ts';
import { Scheduler, type ScheduleEnv } from '../../server/src/features/schedules/runner.ts';
import type { ScheduleFields } from '../../server/src/features/schedules/store.ts';
import type { SessionManager } from '../../server/src/features/sessions/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const project = { id: 'p1', name: 'P', path: tempDir('job-project') } as unknown as ProjectRecord;
const sessions = { get: () => undefined, isActive: () => false, activeCount: () => 0, descriptor: () => null } as unknown as SessionManager;
const env = (jobs: ScheduleEnv['jobs']): ScheduleEnv => ({ registry: { get: () => project }, sessions, extras: async () => ({}) as never, jobs });

describe('a schedule job cut off by a stop', () => {
  it('is on disk while it runs and is logged cancelled by the first tick after a restart', async () => {
    const data = tempDir('job-restart');
    const config = loadConfig(isolatedEnv(data));
    const first = new Scheduler(config, new Store(data));
    const fields = { projectId: 'p1', title: 'Drift', prompt: '', providerId: '', mode: '', cadence: { kind: 'interval', hours: 24 }, enabled: false, connections: [], timeZone: 'UTC', job: 'kit-drift' } as unknown as ScheduleFields;
    const s = first.store.add(fields);
    await first.runNow(s.id, env(() => new Promise(() => {})));
    expect(first.store.get(s.id)?.active).toMatchObject({ sessionId: null });

    const after = new Scheduler(config, new Store(data));
    expect(after.store.get(s.id)?.active).toMatchObject({ sessionId: null });
    await after.tick(env(async () => ({ ok: true, text: 'unused' })));
    const stored = after.store.get(s.id)!;
    expect(stored.active).toBeNull();
    expect(stored.runs[0]).toMatchObject({ outcome: 'cancelled', summary: 'The app stopped while the job ran.' });
    expect(stored.trust).toBeNull();
  });

  it('is cleared and logged normally when it ends in the same process', async () => {
    const data = tempDir('job-done');
    const scheduler = new Scheduler(loadConfig(isolatedEnv(data)), new Store(data));
    const s = scheduler.store.add({ projectId: 'p1', title: 'Drift', prompt: '', providerId: '', mode: '', cadence: { kind: 'interval', hours: 24 }, enabled: false, connections: [], timeZone: 'UTC', job: 'kit-drift' } as unknown as ScheduleFields);
    await scheduler.runNow(s.id, env(async () => ({ ok: true, text: 'done' })));
    await new Promise((r) => setTimeout(r, 0));
    expect(scheduler.store.get(s.id)).toMatchObject({ active: null, runs: [expect.objectContaining({ outcome: 'passed', summary: 'done' })] });
  });
});
