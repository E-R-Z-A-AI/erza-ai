import { cfg, type StepExecutor } from '../../../engine/steps.ts';
import { DURATION_UNITS_MS, parkFor } from '../../../engine/waits.ts';

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const c = cfg<{ timeout?: { amount: number; unit: keyof typeof DURATION_UNITS_MS } }>(ctx.node);
    const dueAt = c.timeout ? Date.now() + c.timeout.amount * DURATION_UNITS_MS[c.timeout.unit] : null;
    return { port: null, park: parkFor('Waiting for a form page.', { kind: 'event' }, dueAt) };
  },
};
