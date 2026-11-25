import { afterEach, describe, expect, it } from 'vitest';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { workflowProjectConfig } from '../../server/src/shared/config/workflow-project.ts';
import { runBudget } from '../../server/src/features/workflows/engine/run-budget.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { PERSONAL_SCOPE, localOwner } from '../../server/src/features/access/index.ts';
import { cel, dynamicWorld, edge, flowDef, model, state, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

// Each child spends one priced model call of $0.01.
async function budgetedWorld(loopUsd = 50) {
  const w = await dynamicWorld();
  worlds.push(w);
  const notes: AuditNote[] = [];
  const budget = runBudget({ runs: w.runs, definition: async (wid, vid) => (await w.store.version(wid, vid)).definition, ceilingUsd: 10, loopUsd, stepUsd: 0.5, audit: (n) => notes.push(n) });
  w.bindings.dynamic!.budgetLeft = budget.left;
  return { w, notes };
}
const kid = () => flowDef([model('m', 'out', 'work {{ inputs.item }}')], [edge('start', 'm'), edge('m', 'end')], state('out'));
const loop = (kidId: string, budgetUsd?: number) => ({
  ...flowDef([{ id: 'fan', type: 'flow.map', config: { items: cel('[1, 2, 3, 4, 5]'), workflowId: kidId, output: 'results', errors: 'failed', concurrency: 1, onItemError: 'collect-errors' } }], [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: { type: 'array' }, reducer: 'last' }, failed: { schema: { type: 'array' }, reducer: 'last' } }),
  ...(budgetUsd ? { settings: { budgetUsd } } : {}),
});

describe('the budget of a loop with its items', () => {
  it('AC-10: with nothing left the remaining items are skipped with the reason and no child starts', async () => {
    const { w, notes } = await budgetedWorld();
    const kidId = w.publish(kid(), 'kid');
    const done = await w.until(await w.run(w.publish(loop(kidId, 0.02))), 'finished');
    expect((done.values.results as unknown[]).filter(Boolean)).toHaveLength(2);
    expect(done.values.failed).toEqual([2, 3, 4].map((index) => ({ index, error: expect.stringContaining('used its budget') })));
    expect((await w.runsOf(kidId)).length).toBe(2);
    expect(w.calls.model).toHaveLength(2);
    expect(notes).toEqual([expect.objectContaining({ action: 'loop budget reached', outcome: 'refused' })]);
    expect(JSON.stringify(notes)).not.toContain('work ');
  });

  it('AC-S6: a definition budget above the loop ceiling is held to the ceiling', async () => {
    const { w } = await budgetedWorld(0.03);
    const kidId = w.publish(kid(), 'kid');
    const done = await w.until(await w.run(w.publish(loop(kidId, 1_000))), 'finished');
    expect((done.values.results as unknown[]).filter(Boolean)).toHaveLength(3);
    expect((await w.runsOf(kidId)).length).toBe(3);
  });

  it('AC-S6: a zero setting does not switch the ceiling off and a missing one takes the default', () => {
    expect(() => workflowProjectConfig({ ACC_WORKFLOW_LOOP_RUN_USD: '0' })).toThrow(/at least 0\.01/);
    expect(workflowProjectConfig({}).workflowLoopRunUsd).toBe(50);
  });

  it('AC-S6: spend that cannot be read fails the map step and starts no item', async () => {
    const { w } = await budgetedWorld();
    w.bindings.dynamic!.budgetLeft = async () => { throw new Error('the spend could not be read'); };
    const kidId = w.publish(kid(), 'kid');
    const failed = await w.until(await w.run(w.publish(loop(kidId))), 'failed');
    expect(failed.failure).toContain('could not be read');
    expect(await w.runsOf(kidId)).toHaveLength(0);
  });

  it('ten items started together spend no more than the tree budget, each session using all it was granted', async () => {
    const w = await dynamicWorld(undefined, { mapMax: 10, mapConcurrency: 10, mapConcurrencyMax: 10 });
    worlds.push(w);
    const budget = runBudget({ runs: w.runs, definition: async (wid, vid) => (await w.store.version(wid, vid)).definition, ceilingUsd: 10, loopUsd: 1, stepUsd: 0.05 });
    const caps: number[] = [];
    const polls = new Map<string, number>();
    const record = (id: string) => {
      const n = (polls.get(id) ?? 0) + 1;
      polls.set(id, n);
      const cap = caps[Number(id.slice(1))];
      return n < 3 ? { id, status: 'running', turn: 1, events: [] } : { id, status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }, { kind: 'result', turn: 1, ok: true, costUsd: cap }] };
    };
    w.bindings.runtime = sessionStep({
      labelChars: 120, pollMs: 5,
      spend: { budget: budget.grant, release: budget.release, attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: ((_p: unknown, _r: unknown, _prompt: string, _u: unknown, more: { ceiling: { budgetUsd: number } }) => { caps.push(more.ceiling.budgetUsd); return record(`s${caps.length - 1}`); }) as never, get: ((id: string) => record(id)) as never, cancel: () => true as never },
      projects: { get: () => ({ id: 'proj' }) as never },
      personas: { open: async (id) => ({ session: { id, name: id, denies: ['write'] as never }, text: 't', profileId: 'claude' }) },
    });
    const kidId = w.publish(flowDef([{ id: 'work', type: 'agent.persona', config: { personaId: 'reader', prompt: 'look', output: 'out' } }], [edge('start', 'work'), edge('work', 'end')], state('out')), 'kid');
    const map = w.publish(flowDef([{ id: 'fan', type: 'flow.map', config: { items: cel('[0, 1, 2, 3, 4, 5, 6, 7, 8, 9]'), workflowId: kidId, output: 'results', errors: 'failed', concurrency: 10, onItemError: 'collect-errors' } }], [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: { type: 'array' }, reducer: 'last' }, failed: { schema: { type: 'array' }, reducer: 'last' } }));
    await w.until(await w.service.start({ workflowId: map, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: 'proj', trigger: { kind: 'schedule', id: null } }), 'finished');
    expect(caps.length).toBeGreaterThan(0);
    expect(caps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1 + 1e-9);
  });
});
