import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import type { RunStore } from '../engine/run-store.ts';
import type { WorkflowStore } from '../store.ts';
import type { Subscribers } from './subscribers.ts';

export interface RunTriggerDeps {
  subscribers: Subscribers;
  runs: Pick<RunStore, 'get' | 'steps'>;
  workflows: Pick<WorkflowStore, 'get' | 'version'>;
  chainDepth: number;
  inputChars: number;
}
export interface FinishedEvent { runId: string; workflowId: string; outcome: 'finished' | 'failed' | 'cancelled' }

const chainOf = (input: unknown): number => { const c = (input as { chain?: unknown } | null)?.chain; return typeof c === 'number' ? c : 0; };
const isErrorRun = (input: unknown): boolean => !!input && typeof input === 'object' && 'failure' in input && 'chain' in input;

// A workflow that ended starts the workflows waiting on it, and its error workflow when it failed. A chain stops at the depth limit, and an error workflow never starts another.
export async function onRunFinished(d: RunTriggerDeps, e: FinishedEvent): Promise<void> {
  const run = await d.runs.get(e.runId);
  if (!run) return;
  const chain = chainOf(run.input);
  if (chain >= d.chainDepth) return;

  const heard = (await d.subscribers.of('trigger.workflow_finished')).filter((s) => s.config.workflowId === e.workflowId && (!s.config.status || s.config.status === e.outcome));
  const output = JSON.stringify(run.output ?? null).length <= d.inputChars ? run.output : null;
  for (const s of heard) {
    await d.subscribers.start(s.workflowId, { runId: e.runId, workflowId: e.workflowId, status: e.outcome, output, failure: run.failure, chain: chain + 1 }, `finished:${e.runId}`, `finished:${s.workflowId}:${e.runId}`);
  }

  if (e.outcome !== 'failed' || isErrorRun(run.input)) return;
  const def = (await d.workflows.version(run.workflowId, run.versionId)).definition as WorkflowDefinition;
  const target = def.settings?.errorWorkflowId;
  if (!target) return;
  const failedStep = (await d.runs.steps(e.runId)).filter((s) => s.state === 'failed').at(-1);
  const name = (await d.workflows.get(run.workflowId).catch(() => null))?.workflow.name ?? null;
  const failure = { runId: e.runId, workflowId: run.workflowId, workflowName: name, reason: run.failure, nodeId: failedStep?.nodeId ?? null };
  await d.subscribers.start(target, { failure, chain: chain + 1 }, `error:${e.runId}`, `error:${e.runId}`, run.scope, run.runAs);
}
