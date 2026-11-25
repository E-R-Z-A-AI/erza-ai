import type { DynamicBindings, DynamicLimits } from './dynamic-port.ts';
import type { FlowBindings } from './flow-port.ts';
import type { RunStore } from './run-store.ts';
import type { RunService } from './service.ts';

export interface DynamicDeps { limits: DynamicLimits; runs: RunStore; service: () => RunService; flow: FlowBindings; budgetLeft?: DynamicBindings['budgetLeft'] }

export function dynamicBindings(d: DynamicDeps): DynamicBindings {
  return {
    limits: d.limits,
    items: d.runs.maps,
    startChild: (request) => d.flow.startChild(request),
    async child(runId) {
      const run = await d.runs.get(runId);
      if (!run) return null;
      const priced = (await d.runs.steps(runId)).map((s) => s.costUsd).filter((c): c is number => c !== null);
      return { status: run.status, output: run.output, failure: run.failure, costUsd: priced.length ? priced.reduce((a, b) => a + b, 0) : null };
    },
    async cancelChild(runId, scope, reason) { await d.service().cancel(runId, scope, reason); },
    recordedRoute: (runId, nodeId, visit) => d.runs.routeChoice(runId, nodeId, visit),
    ...(d.budgetLeft ? { budgetLeft: d.budgetLeft } : {}),
  };
}
