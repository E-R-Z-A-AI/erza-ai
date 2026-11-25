import { afterEach, describe, expect, it } from 'vitest';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import type { ProjectRecord } from '../../server/src/features/projects/index.ts';
import { scheduleFields } from '../../server/src/features/schedules/input.ts';
import { Scheduler, type ScheduleEnv } from '../../server/src/features/schedules/runner.ts';
import type { ScheduleFields } from '../../server/src/features/schedules/store.ts';
import type { SessionManager } from '../../server/src/features/sessions/index.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { HttpError } from '../../server/src/shared/http.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { cel, dynamicWorld, edge, flowDef, LANG, type DynamicWorld } from '../support/dynamic-world.ts';
import { tempDir } from '../support/fixture.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const held = (singleRun: boolean) => ({ ...flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'Hold' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]), settings: { singleRun } });
const start = (w: DynamicWorld, id: string, projectId: string) => w.service.start({ workflowId: id, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId });

describe('one open run of a workflow per project', () => {
  it('AC-11: a second start is refused with run-open and the open run\'s id; a run of another project starts', async () => {
    const w = await dynamicWorld();
    worlds.push(w);
    const id = w.publish(held(true));
    const first = await start(w, id, 'p1');
    await w.until(first, 'waiting');
    const refused = await start(w, id, 'p1').catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpError);
    expect(refused).toMatchObject({ status: 409, code: 'run-open', details: { openRunId: first } });
    const other = await start(w, id, 'p2');
    expect(other).not.toBe(first);
    await w.service.cancel(first, PERSONAL_SCOPE, 'done');
    expect(await start(w, id, 'p1')).toBeTruthy();
  });

  it('starts made in the same instant open one run; the others are refused with run-open', async () => {
    const w = await dynamicWorld();
    worlds.push(w);
    const id = w.publish(held(true));
    const tries = await Promise.allSettled(Array.from({ length: 5 }, () => start(w, id, 'p1')));
    const opened = tries.filter((t) => t.status === 'fulfilled');
    expect(opened).toHaveLength(1);
    for (const t of tries.filter((x) => x.status === 'rejected')) expect((t as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: 'run-open' });
    expect((await w.runsOf(id)).filter((r) => !['finished', 'failed', 'cancelled'].includes(r.status))).toHaveLength(1);
  });

  it('AC-11: without singleRun two runs start side by side; children of an open loop are never refused', async () => {
    const w = await dynamicWorld();
    worlds.push(w);
    const id = w.publish(held(false));
    await start(w, id, 'p1');
    expect(await start(w, id, 'p1')).toBeTruthy();
    const kid = w.publish(held(true), 'kid');
    const loop = w.publish({ ...flowDef([{ id: 'fan', type: 'flow.map', config: { items: cel('[1, 2]'), workflowId: kid, output: 'r', concurrency: 2 } }], [edge('start', 'fan'), edge('fan', 'end')], { r: { schema: {}, reducer: 'last' } }), settings: { singleRun: true } });
    await start(w, loop, 'p1');
    await w.waitFor(async () => (await w.runsOf(kid)).filter((r) => r.status === 'waiting').length === 2);
  });

  it('AC-11: a schedule whose workflow still has a run open records skipped-busy', async () => {
    const data = tempDir('single-run-schedule');
    const config = loadConfig(isolatedEnv(data));
    const scheduler = new Scheduler(config, new Store(data));
    const project = { id: 'p1', name: 'P', path: tempDir('single-run-project') } as unknown as ProjectRecord;
    const sessions = { get: () => undefined, isActive: () => false, activeCount: () => 0, descriptor: () => null } as unknown as SessionManager;
    const env: ScheduleEnv = { registry: { get: () => project }, sessions, extras: async () => ({}) as never, jobs: async () => ({ ok: false, skipped: 'busy', text: 'Skipped: the last run is still going.' }) };
    const s = scheduler.store.add(scheduleFields({ projectId: 'p1', title: 'Loop', job: 'workflow', workflowId: 'w-1', cadence: { kind: 'interval', hours: 24 }, timeZone: 'UTC' }, config, env) as ScheduleFields);
    await scheduler.runNow(s.id, env);
    await new Promise((r) => setTimeout(r, 0));
    expect(scheduler.store.get(s.id)?.runs[0]).toMatchObject({ outcome: 'skipped-busy' });
  });

  it('the validator warns when a project loop leaves singleRun off', () => {
    const loop = flowDef([{ id: 'cards', type: 'board.card', config: { status: 'todo' } }, { id: 'fan', type: 'flow.map', config: { items: cel('[1]'), workflowId: 'kid', output: 'r' } }], [edge('start', 'cards'), edge('cards', 'fan'), edge('fan', 'end')], { r: { schema: {}, reducer: 'last' } });
    const warned = (def: unknown) => validateWorkflow(def, LANG).issues.some((i) => i.pointer === '/settings/singleRun' && i.level === 'warning');
    expect(warned(loop)).toBe(true);
    expect(warned({ ...loop, settings: { singleRun: true } })).toBe(false);
  });
});
