import { flowOf, text, type Expr } from '../../../engine/step-access.ts';
import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: false, step: 'notify',
  run: async (ctx) => {
    const c = cfg<{ title?: string; message: Expr | string }>(ctx.node);
    const f = flowOf(ctx);
    if (!f.notify) throw new Error(`${ctx.node.id}: no notification address is set; set ACC_NOTIFY_URL.`);
    await f.notify({ title: c.title ?? 'ERZA', message: text(ctx, c.message, 'the message'), projectId: ctx.run.projectId });
    return next;
  },
};
