import { randomUUID } from 'node:crypto';
import { cfg, type StepExecutor } from '../../../engine/steps.ts';
import { DURATION_UNITS_MS } from '../../../engine/waits.ts';

interface HandoffConfig { history: string; timeout?: { amount: number; unit: 'minutes' | 'hours' } }

export const HANDOFF_QUESTION = 'Handed to staff';

// The conversation parks while staff talk; no model is called for it until the step leaves by an exit.
export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const c = cfg<HandoffConfig>(ctx.node);
    const id = randomUUID();
    return {
      port: null,
      park: { interruptId: id, interrupt: { id, question: HANDOFF_QUESTION, allowed: [], timeoutMs: null, timeoutDecision: null, waits: { kind: 'event' } }, dueAt: c.timeout ? Date.now() + c.timeout.amount * DURATION_UNITS_MS[c.timeout.unit] : null },
    };
  },
};
