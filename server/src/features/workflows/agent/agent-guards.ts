import type { Guard } from '../../../../../contracts/workflow-agent.ts';
import type { EngineEventBody, RuntimeBindings, StepRequest } from '../engine/port.ts';

import { evaluateGuard, type CheckModel, type GuardDeps } from './guard-engine.ts';

export { modelChecker } from './model-checker.ts';

export interface GuardRun {
  on: 'input' | 'output';
  text: string;
  guards: Guard[];
  deps: GuardDeps;
  nodeId: string;
  emit: (e: Extract<EngineEventBody, { kind: 'guard' }>) => void;
  // Asks the model again with the reason; returns the new text. Absent on input, where nothing was answered yet.
  retry?: (reason: string) => Promise<string>;
}

const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);

// Runs the guards of one side in order. A failure ends the step unless the guard sanitizes (masked and goes on) or retries (the model answers once more, and that answer is checked again).
export async function applyGuards(r: GuardRun): Promise<{ text: string; costUsd: number | null }> {
  let text = r.text;
  let costUsd: number | null = 0;
  for (const g of r.guards.filter((x) => x.on === r.on)) {
    const event = (outcome: 'passed' | 'sanitized' | 'failed' | 'retried', reason: string, cost: number | null) => r.emit({ kind: 'guard', nodeId: r.nodeId, guardId: g.id, on: r.on, outcome, reason, costUsd: cost });
    let res = await evaluateGuard(g, text, r.deps);
    costUsd = sum(costUsd, res.costUsd);
    if (!res.passed && g.action === 'retry' && r.retry) {
      event('retried', res.reason, res.costUsd);
      text = await r.retry(res.reason);
      res = await evaluateGuard(g, text, r.deps);
      costUsd = sum(costUsd, res.costUsd);
    }
    if (!res.passed) { event('failed', res.reason, res.costUsd); throw new Error(`The guard "${g.id}" stopped the ${r.on}: ${res.reason}`); }
    event(res.sanitized ? 'sanitized' : 'passed', res.reason, res.costUsd);
    text = res.text;
  }
  return { text, costUsd };
}
