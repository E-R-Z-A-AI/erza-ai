import { randomUUID } from 'node:crypto';
import { cfg, type StepExecutor } from '../../../engine/steps.ts';
import { DURATION_UNITS_MS } from '../../../engine/waits.ts';
import { said, type ReplyConfig } from '../said.ts';

interface WaitConfig extends ReplyConfig { output: string; secret?: string; timeout?: { amount: number; unit: keyof typeof DURATION_UNITS_MS } }

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const c = cfg<WaitConfig>(ctx.node);
    const { text, history, limits } = said(ctx, c);
    const ms = c.timeout ? c.timeout.amount * DURATION_UNITS_MS[c.timeout.unit] : limits.chatReplyTimeoutMs;
    const id = randomUUID();
    return {
      port: null, writes: { [c.history]: history },
      park: { interruptId: id, interrupt: { id, question: text, allowed: [], timeoutMs: null, timeoutDecision: null, waits: { kind: 'event' } }, dueAt: ms > 0 ? Date.now() + ms : null },
    };
  },
};
