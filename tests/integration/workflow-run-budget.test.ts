import { describe, expect, it } from 'vitest';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import type { AuditNote } from '../../server/src/shared/audit.ts';
import { graphConfig } from '../../server/src/shared/config/graph.ts';
import { policyGate } from '../../server/src/features/workflows/engine/policy-gate.ts';
import type { GateRequest } from '../../server/src/features/workflows/engine/port.ts';
import { runBudget } from '../../server/src/features/workflows/engine/run-budget.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';

type Step = { nodeId: string; state: string; costUsd: number | null };
const def = (budgetUsd?: number): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object' }, outputs: { type: 'object' }, state: {}, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'a', type: 'agent.persona', config: {} }, { id: 'b', type: 'agent.persona', config: {} }, { id: 'm', type: 'model.call', config: {} }],
  edges: [], ...(budgetUsd ? { settings: { budgetUsd } } : {}),
});
const budgetOf = (steps: Step[], budgetUsd?: number, notes: AuditNote[] = []) => runBudget({
  runs: { get: async (id) => (id === 'r1' ? { workflowId: 'w', versionId: 'v' } : null) as never, steps: async () => steps.map((s, i) => ({ visit: i, attempt: 1, ms: null, error: null, ...s })) },
  definition: async () => def(budgetUsd), ceilingUsd: 10, stepUsd: 0.5, audit: (n) => notes.push(n),
});
const req = (nodeId: string, kind: GateRequest['kind'] = 'runtime'): GateRequest => ({ kind, runId: 'r1', nodeId, scope: PERSONAL_SCOPE, projectId: 'proj' });
const open = { deniedTiers: [], allowedModels: null, egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, approvalRequired: [] };
const gateWith = (budget: ReturnType<typeof budgetOf>) => policyGate({ policies: { effective: async () => open as never }, runs: { monthSpend: async () => 0 }, modelOf: () => null, budget: budget.refusal });

describe('the run budget of a workflow with persona steps', () => {
  it('counts priced steps as priced and an unpriced persona step at the step price, never the step being started', async () => {
    const b = budgetOf([{ nodeId: 'a', state: 'done', costUsd: null }, { nodeId: 'b', state: 'done', costUsd: 1.25 }, { nodeId: 'm', state: 'done', costUsd: null }, { nodeId: 'a', state: 'failed', costUsd: 0 }, { nodeId: 'b', state: 'running', costUsd: null }]);
    expect(await b.of('r1', 'b')).toEqual({ limitUsd: 10, spentUsd: 2.25 });
    expect(await b.of('r1', 'm')).toEqual({ limitUsd: 10, spentUsd: 2.75 });
  });

  it('stops a run before the persona step once the budget is spent, with the reason, and audits it without text', async () => {
    const notes: AuditNote[] = [];
    const spent = Array.from({ length: 4 }, (): Step => ({ nodeId: 'b', state: 'done', costUsd: 1 }));
    expect(await gateWith(budgetOf(spent, 5, notes))(req('a'))).toBeNull();
    const why = await gateWith(budgetOf([...spent, { nodeId: 'a', state: 'done', costUsd: null }, { nodeId: 'b', state: 'done', costUsd: 0.5 }], 5, notes))(req('a'));
    expect(why).toMatch(/spent \$5\.00 of its \$5\.00 budget, so the persona step a was not started/);
    expect(notes).toEqual([expect.objectContaining({ action: 'run budget reached', outcome: 'refused', detail: 'run r1, step a: $5.00 of $5.00' })]);
    expect(await gateWith(budgetOf([{ nodeId: 'b', state: 'done', costUsd: 20 }]))(req('m', 'model'))).toBeNull();
  });

  it('refuses the step when the budget cannot be read', async () => {
    const lost = runBudget({ runs: { get: async () => null, steps: async () => [] }, definition: async () => def(), ceilingUsd: 10, stepUsd: 0.5 });
    expect(await gateWith(lost)(req('a'))).toMatch(/run budget could not be read/);
  });

  it('gives a session no more than the run has left, and starts none when nothing is left', async () => {
    const ceilings: unknown[] = [];
    const record = { id: 's1', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] };
    const run = (left: { limitUsd: number; spentUsd: number }) => sessionStep({
      labelChars: 120,
      spend: { budget: async () => left, attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: ((_p: unknown, _r: unknown, _t: unknown, _m: unknown, m: { ceiling: unknown }) => { ceilings.push(m.ceiling); return record; }) as never, get: () => record as never, cancel: () => true as never },
      projects: { get: () => ({ id: 'proj' }) as never },
      personas: { open: async () => ({ session: { id: 'p1', name: 'P', denies: [] }, text: 't', profileId: 'claude' }) },
      pollMs: 1,
    });
    const base = { runId: 'r1', projectId: 'proj', personaId: 'p1', prompt: 'go', nodeId: 'a', onHandle: () => {}, signal: new AbortController().signal };
    await run({ limitUsd: 10, spentUsd: 7 })({ ...base, attended: true } as never);
    await run({ limitUsd: 10, spentUsd: 8 })(base as never);
    await run({ limitUsd: 10, spentUsd: 1 })(base as never);
    expect(ceilings).toEqual([{ minutes: null, turns: null, budgetUsd: 3 }, { minutes: 30, turns: 50, budgetUsd: 2 }, { minutes: 30, turns: 50, budgetUsd: 5 }]);
    await expect(run({ limitUsd: 10, spentUsd: 10 })(base as never)).rejects.toThrow(/used its budget/);
    expect(ceilings).toHaveLength(3);
  });

  it('cannot be raised by a definition above the setting, and a zero or missing setting does not switch it off', async () => {
    expect((await budgetOf([], 50).of('r1', 'a')).limitUsd).toBe(10);
    expect((await budgetOf([], 2).of('r1', 'a')).limitUsd).toBe(2);
    expect(graphConfig({}).workflowTeamRunUsd).toBe(10);
    expect(graphConfig({}).workflowTeamStepUsd).toBe(0.5);
    expect(() => graphConfig({ ACC_WORKFLOW_TEAM_RUN_USD: '0' })).toThrow(/at least 0.01/);
    expect(() => graphConfig({ ACC_WORKFLOW_TEAM_STEP_USD: '0' })).toThrow(/at least 0.01/);
    expect(graphConfig({ ACC_WORKFLOW_TEAM_RUN_USD: '' }).workflowTeamRunUsd).toBe(10);
  });
});
