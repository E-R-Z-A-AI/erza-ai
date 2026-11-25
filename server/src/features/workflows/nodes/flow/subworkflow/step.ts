import { flowOf, text, type Expr } from '../../../engine/step-access.ts';
import { cfg, type StepExecutor } from '../../../engine/steps.ts';
import { parkFor } from '../../../engine/waits.ts';

export const step: StepExecutor = {
  idempotent: true,
  run: async (ctx) => {
    const c = cfg<{ workflowId: string | Expr; inputs?: Record<string, Expr> }>(ctx.node);
    const input = Object.fromEntries(Object.entries(c.inputs ?? {}).map(([k, e]) => [k, ctx.evaluate(e)]));
    const { run } = ctx;
    const child = await flowOf(ctx).startChild({ workflowId: typeof c.workflowId === 'string' ? c.workflowId : text(ctx, c.workflowId, 'the workflow'), input, parent: { id: run.id, scope: run.scope, runAs: run.runAs, projectId: run.projectId, nodeId: ctx.node.id }, key: `sub:${run.id}:${ctx.node.id}:${ctx.vars.visits}`, from: 'node' });
    return { port: null, park: parkFor(`Waiting for the workflow run ${child}.`, { kind: 'run', runId: child }, null) };
  },
};
