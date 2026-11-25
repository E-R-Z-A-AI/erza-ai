import { askToRun, cfg, fieldsOf, next, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: false, step: 'service',
  run: async (ctx) => {
    if (!ctx.bindings.service) throw new Error('Service steps are not available: no service connections are configured.');
    const c = cfg<{ connection: string; service: string; action: string; input?: Record<string, unknown>; output: string }>(ctx.node);
    const r = await ctx.bindings.service({ ...ctx.request, workflowId: ctx.run.workflowId, connectionId: c.connection, service: c.service, action: c.action, input: fieldsOf(ctx, c.input), approved: ctx.port === 'approved' });
    if (r.kind === 'needs-approval') return { port: null, park: askToRun(r.question, r.remember, r.risk) };
    return { ...next, writes: { [c.output]: r.result } };
  },
};
