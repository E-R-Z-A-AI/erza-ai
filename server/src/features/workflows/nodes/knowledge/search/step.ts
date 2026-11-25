import type { Knowledge } from '../../../../../../../contracts/workflow-agent.ts';
import { searchIn } from '../../../engine/knowledge-scope.ts';
import { personal, text, type Expr } from '../../../engine/step-access.ts';
import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: true,
  run: async (ctx) => {
    const c = cfg<{ query: Expr | string; output: string; limit?: number; sources?: (string | Knowledge)[] }>(ctx.node);
    const f = personal(ctx);
    const q = text(ctx, c.query, 'the query');
    return { ...next, writes: { [c.output]: await searchIn(f, ctx.run.projectId, c.sources, q, c.limit ?? f.limits.searchLimit) } };
  },
};
