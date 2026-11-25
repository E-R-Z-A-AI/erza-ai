import { cfg, type StepExecutor } from '../../../engine/steps.ts';
import { DURATION_UNITS_MS, parkFor } from '../../../engine/waits.ts';

export const resumePath = (runId: string, nodeId: string) => `/hooks/workflows/runs/${runId}/resume/${nodeId}`;

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const c = cfg<{ timeout?: { amount: number; unit: keyof typeof DURATION_UNITS_MS }; output: string; urlOutput?: string }>(ctx.node);
    const dueAt = c.timeout ? Date.now() + c.timeout.amount * DURATION_UNITS_MS[c.timeout.unit] : null;
    return { port: null, ...(c.urlOutput ? { writes: { [c.urlOutput]: resumePath(ctx.run.id, ctx.node.id) } } : {}), park: parkFor('Waiting for an event.', { kind: 'event' }, dueAt) };
  },
};
