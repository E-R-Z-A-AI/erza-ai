import { personal, text, type Expr } from '../../../engine/step-access.ts';
import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: false,
  run: async (ctx) => {
    const c = cfg<{ text: Expr | string; kind: string; why?: Expr | string }>(ctx.node);
    const result = await personal(ctx).memoryOffer({ runId: ctx.run.id, text: text(ctx, c.text, 'the memory'), kind: c.kind, ...(c.why ? { why: text(ctx, c.why, 'the reason') } : {}) });
    if (result === 'paused') throw new Error(`${ctx.node.id}: memory is paused, so nothing was offered.`);
    return next;
  },
};
