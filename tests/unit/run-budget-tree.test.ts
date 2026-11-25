import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { runBudget } from '../../server/src/features/workflows/engine/run-budget.ts';

type Step = { nodeId: string; state: string; costUsd: number | null };
const def = (nodes: string[], budgetUsd?: number): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object' }, outputs: { type: 'object' }, state: {}, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes.map((t, i) => ({ id: `n${i}`, type: t, config: {} }))], edges: [], ...(budgetUsd ? { settings: { budgetUsd } } : {}),
});
// root -> a, b; a -> a1: every run with its own steps.
const tree = (rootDef: WorkflowDefinition, steps: Record<string, Step[]>, childDef = def(['agent.persona'])) => {
  const parents: Record<string, string | null> = { root: null, a: 'root', b: 'root', a1: 'a' };
  return runBudget({
    runs: {
      get: async (id) => (id in parents ? { workflowId: id === 'root' ? 'loop' : 'item', versionId: 'v', parentRunId: parents[id] } : null) as never,
      steps: async (id) => (steps[id] ?? []).map((s, i) => ({ visit: i, attempt: 1, ms: null, error: null, ...s })),
      childrenOf: async (id) => Object.entries(parents).filter(([, p]) => p === id).map(([c]) => ({ id: c, status: 'running' as const })),
    },
    definition: async (workflowId) => (workflowId === 'loop' ? rootDef : childDef), ceilingUsd: 10, loopUsd: 50, stepUsd: 0.5,
  });
};
const spend = (usd: number): Step[] => [{ nodeId: 'n0', state: 'done', costUsd: usd }];

describe('the budget of a run with every run below it', () => {
  it('AC-10: sums the root and every run below it, an unpriced session step at the step price', async () => {
    const b = tree(def(['flow.map']), { root: spend(1), a: spend(2), b: [{ nodeId: 'n0', state: 'done', costUsd: null }], a1: spend(3) });
    expect(await b.left('a1', 'n0')).toBe(50 - 6.5);
  });

  it('AC-10: a child\'s session never gets more than the tree has left, even when its own budget has more', async () => {
    const b = tree(def(['flow.map'], 20), { root: spend(1), a: spend(5), b: spend(13) });
    expect(await b.of('a1', 'n0')).toEqual({ limitUsd: 20, spentUsd: 19, tree: true });
    expect(await b.refusal({ kind: 'runtime', runId: 'a1', nodeId: 'n0', scope: { kind: 'personal', id: 'owner' }, projectId: null })).toBeNull();
    const spent = tree(def(['flow.map'], 20), { root: spend(1), a: spend(6), b: spend(13) });
    expect(await spent.refusal({ kind: 'runtime', runId: 'a1', nodeId: 'n0', scope: { kind: 'personal', id: 'owner' }, projectId: null })).toMatch(/with the runs below it has spent \$20\.00 of its \$20\.00/);
  });

  it('AC-10: a child with less left of its own keeps its own limit', async () => {
    const b = tree(def(['flow.map']), { a1: spend(9.5) });
    expect(await b.of('a1', 'n1')).toEqual({ limitUsd: 10, spentUsd: 9.5 });
  });

  it('AC-S6: a definition cannot raise the tree budget above the loop ceiling; a root without a map keeps the team ceiling', async () => {
    expect(await tree(def(['flow.map'], 1_000), {}).left('root', 'n0')).toBe(50);
    expect(await tree(def(['agent.persona'], 1_000), {}).left('root', 'n0')).toBe(10);
  });

  it('AC-S6: spend that cannot be read throws, so the step does not run', async () => {
    const b = runBudget({ runs: { get: async (id) => (id === 'kid' ? { workflowId: 'w', versionId: 'v', parentRunId: 'gone' } : null) as never, steps: async () => [], childrenOf: async () => [] }, definition: async () => def(['flow.map']), ceilingUsd: 10, loopUsd: 50, stepUsd: 0.5 });
    await expect(b.of('kid', 'n0')).rejects.toThrow(/gone/);
    await expect(b.left('kid', 'n0')).rejects.toThrow(/gone/);
  });
});
