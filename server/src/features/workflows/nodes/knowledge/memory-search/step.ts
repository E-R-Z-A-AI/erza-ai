import { personal, text, type Expr } from '../../../engine/step-access.ts';
import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: true,
  run: async (ctx) => {
    const c = cfg<{ query: Expr | string; output: string; limit?: number }>(ctx.node);
    const f = personal(ctx);
    return { ...next, writes: { [c.output]: await f.memorySearch(text(ctx, c.query, 'the query'), c.limit ?? f.limits.searchLimit, ctx.run.projectId) } };
  },
};
