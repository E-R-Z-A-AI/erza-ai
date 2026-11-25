import type { WorkflowNode } from '../../../../../contracts/workflows.ts';
import type { RuntimeBindings, StepRequest } from './port.ts';
import type { RunStore } from './run-store.ts';
import type { Outcome } from './steps.ts';

const asText = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v ?? null));

// A step with a done-when line passes only when the independent checker says it is met; no verdict fails the step.
export async function enforceDoneWhen(a: { keepChars: number; runs: RunStore; runId: string; node: WorkflowNode; outcome: Outcome; bindings: RuntimeBindings; request: StepRequest }): Promise<Outcome> {
  const { doneWhen } = a.node;
  if (!doneWhen || a.outcome.park) return a.outcome;
  const output = Object.values(a.outcome.writes ?? {}).map(asText).join('\n\n');
  const profileId = (a.node.config as { profileId?: string } | undefined)?.profileId;
  const verdict = a.bindings.doneWhen
    ? await a.bindings.doneWhen({ doneWhen, output, request: a.request, ...(profileId ? { profileId } : {}) }).catch((e: unknown) => ({ result: 'unchecked' as const, reason: `the checker failed (${e instanceof Error ? e.message : String(e)}).`, costUsd: null }))
    : { result: 'unchecked' as const, reason: 'no checker is available here.', costUsd: null };
  const kept = verdict.result === 'met' ? {} : { output: output.length > a.keepChars ? `${output.slice(0, a.keepChars)}...` : output };
  await a.runs.commit(a.runId, { events: [{ kind: 'done-when', nodeId: a.node.id, doneWhen, result: verdict.result, reason: verdict.reason, costUsd: verdict.costUsd, ...kept }] });
  if (verdict.result === 'unmet') throw new Error(`The step finished but its "done when" line is not met: ${verdict.reason}`);
  if (verdict.result === 'unchecked') throw new Error(`The step finished but its "done when" line could not be checked, so it did not pass: ${verdict.reason}`);
  const cost = a.outcome.costUsd === undefined || verdict.costUsd === null ? a.outcome.costUsd : a.outcome.costUsd === null ? null : a.outcome.costUsd + verdict.costUsd;
  return { ...a.outcome, costUsd: cost };
}
