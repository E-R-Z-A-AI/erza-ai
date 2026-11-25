import { describe, expect, it } from 'vitest';
import type { PlanRun } from '../../contracts/api.ts';
import { PlanRuns, type PlanDeps } from '../../server/src/features/plans/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { Store } from '../../server/src/shared/store.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const run = (over: Partial<PlanRun>): PlanRun => ({
  id: 'p1', projectId: 'proj', prompt: 'task', state: 'running', reason: null, createdAt: 'a', updatedAt: 'a',
  spec: { goal: 'g', steps: [{ title: 't', files: [], check: 'c' }], checks: [] },
  steps: [{ status: 'running', sessionIds: ['s1'], tries: 1, evidence: null }], ...over,
});

function setup(saved: PlanRun[]) {
  const dir = tempDir('plans');
  const store = new Store(dir);
  for (const r of saved) store.writeJson(`plans/${r.id}.json`, r);
  const cancelled: string[] = [];
  const audited: string[] = [];
  const deps = { config: loadConfig(isolatedEnv(dir)), store, audit: (e: { action: string }) => audited.push(e.action), cancel: (id: string) => { cancelled.push(id); return true; }, log: () => {}, session: () => undefined } as unknown as PlanDeps;
  return { runs: new PlanRuns(deps), store, cancelled, audited };
}

describe('saved plans', () => {
  it('reloads a plan and marks a running one interrupted', () => {
    const { runs, store, audited } = setup([run({}), run({ id: 'p2', state: 'awaiting-approval', steps: [] })]);
    expect(runs.view('p1').plan).toMatchObject({ state: 'interrupted', steps: [{ status: 'failed' }] });
    expect(runs.view('p2').plan?.state).toBe('awaiting-approval');
    expect(store.readJson<PlanRun>('plans/p1.json', null as never).state).toBe('interrupted');
    expect(audited).toContain('plan interrupted');
  });

  it('cancel marks the plan and stops the running step session', () => {
    const { runs, cancelled } = setup([]);
    (runs as unknown as { plans: Map<string, PlanRun> }).plans.set('p1', run({}));
    expect(runs.cancel('p1').state).toBe('cancelled');
    expect(cancelled).toEqual(['s1']);
    expect(() => runs.cancel('p1')).toThrow(/nothing to cancel/);
  });
});
