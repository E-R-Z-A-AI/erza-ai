import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import type { Audit } from '../../../shared/audit.ts';
import type { GateRequest } from './port.ts';
import type { RunRow, RunStore } from './run-store.ts';

// Steps that start a session; what one spends is known only when its session reports it.
export const RUNTIME_TYPES: ReadonlySet<string> = new Set(['agent.persona', 'agent.dispatch']);

export interface RunBudget { limitUsd: number; spentUsd: number; tree?: boolean }
export interface RunBudgetDeps {
  runs: Pick<RunStore, 'get' | 'steps'> & Partial<Pick<RunStore, 'childrenOf'>>;
  definition: (workflowId: string, versionId: string) => Promise<WorkflowDefinition>;
  ceilingUsd: number;
  // The ceiling of a run whose root definition holds a map, with every run below it; unset: ceilingUsd.
  loopUsd?: number;
  stepUsd: number;
  audit?: Audit;
}

const usd = (n: number) => `$${n.toFixed(2)}`;
// A chain longer than this is a loop in the rows, not a real tree.
const DEPTH_GUARD = 64;

// Computed on read from the steps of the run and of every run below its root; nothing is stored for it.
export function runBudget(d: RunBudgetDeps) {
  const row = async (id: string): Promise<Pick<RunRow, 'workflowId' | 'versionId'> & { parentRunId?: string | null }> => {
    const run = await d.runs.get(id);
    if (!run) throw new Error(`The run ${id} is gone.`);
    return run;
  };
  // A cap granted but not yet in its step's handle; grants are made one at a time, so a sibling started in the same instant sees it.
  const granted = new Map<string, number>();
  const key = (runId: string, nodeId: string) => `${runId}\u0000${nodeId}`;
  const spentOf = async (runId: string, def: WorkflowDefinition, skip?: string): Promise<number> => {
    const types = new Map(def.nodes.map((n) => [n.id, n.type]));
    let spent = 0;
    for (const s of await d.runs.steps(runId)) {
      if (s.state === 'running' && s.nodeId === skip) continue;
      const runtime = RUNTIME_TYPES.has(types.get(s.nodeId) ?? '');
      if (runtime && s.state === 'running') { spent += Math.max(s.costUsd ?? 0, s.capUsd ?? granted.get(key(runId, s.nodeId)) ?? d.stepUsd); continue; }
      const unpriced = s.costUsd === null || (s.state !== 'done' && s.costUsd === 0);
      spent += runtime && unpriced ? d.stepUsd : (s.costUsd ?? 0);
    }
    return spent;
  };
  const limitOf = (def: WorkflowDefinition, ceiling: number) => Math.min(def.settings?.budgetUsd ?? ceiling, ceiling);

  const rootOf = async (runId: string): Promise<string> => {
    let id = runId;
    for (let n = 0; n < DEPTH_GUARD; n++) {
      const up = (await row(id)).parentRunId;
      if (!up) return id;
      id = up;
    }
    throw new Error(`The run ${runId} sits deeper than ${DEPTH_GUARD} runs.`);
  };

  const treeOf = async (runId: string, nodeId?: string): Promise<RunBudget> => {
    const rootId = await rootOf(runId);
    const root = await row(rootId);
    const rootDef = await d.definition(root.workflowId, root.versionId);
    const loops = rootDef.nodes.some((n) => n.type === 'flow.map');
    let spentUsd = 0;
    const seen = new Set<string>();
    for (const todo = [rootId]; todo.length;) {
      const id = todo.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const r = id === rootId ? root : await row(id);
      spentUsd += await spentOf(id, id === rootId ? rootDef : await d.definition(r.workflowId, r.versionId), id === runId ? nodeId : undefined);
      if (d.runs.childrenOf) for (const c of await d.runs.childrenOf(id)) todo.push(c.id);
    }
    return { limitUsd: limitOf(rootDef, loops ? d.loopUsd ?? d.ceilingUsd : d.ceilingUsd), spentUsd, tree: true };
  };

  // The run's own budget, or the tree's when that has less left; a child is held to both.
  const of = async (runId: string, nodeId: string): Promise<RunBudget> => {
    const run = await row(runId);
    const def = await d.definition(run.workflowId, run.versionId);
    const own: RunBudget = { limitUsd: limitOf(def, d.ceilingUsd), spentUsd: await spentOf(runId, def, nodeId) };
    const tree = await treeOf(runId, nodeId);
    return tree.limitUsd - tree.spentUsd < own.limitUsd - own.spentUsd ? tree : own;
  };

  const reached = (b: RunBudget, runId: string, at: string, projectId?: string | null) => d.audit?.({ actor: 'app', area: 'workflows', action: b.tree ? 'loop budget reached' : 'run budget reached', ...(projectId ? { projectId } : {}), detail: `run ${runId}, step ${at}: ${usd(b.spentUsd)} of ${usd(b.limitUsd)}`, outcome: 'refused' });

  const refusal = async (req: GateRequest): Promise<string | null> => {
    const b = await of(req.runId, req.nodeId);
    if (b.spentUsd < b.limitUsd) return null;
    reached(b, req.runId, req.nodeId, req.projectId);
    return `This run${b.tree ? ' with the runs below it' : ''} has spent ${usd(b.spentUsd)} of its ${usd(b.limitUsd)} budget, so the persona step ${req.nodeId} was not started.`;
  };

  // What the tree of this run has left, for a map deciding whether to start another item.
  const left = async (runId: string, nodeId: string, projectId?: string | null): Promise<number> => {
    const b = await treeOf(runId);
    const rest = b.limitUsd - b.spentUsd;
    if (rest <= 0) reached(b, runId, nodeId, projectId);
    return rest;
  };
  // The budget a step's session starts within; its cap counts against the tree until release.
  let grants: Promise<unknown> = Promise.resolve();
  const grant = (runId: string, nodeId: string, wantUsd: number | null = null): Promise<RunBudget> => {
    const next = grants.then(async () => {
      const b = await of(runId, nodeId);
      const left = b.limitUsd - b.spentUsd;
      if (left > 0) granted.set(key(runId, nodeId), Math.min(wantUsd ?? Infinity, left));
      return b;
    });
    grants = next.catch(() => undefined);
    return next;
  };
  const release = (runId: string, nodeId: string) => { granted.delete(key(runId, nodeId)); };
  return { of, refusal, left, grant, release };
}
