import { askToRun, cfg, fieldsOf, next, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: false, step: 'tool',
  run: async (ctx) => {
    if (!ctx.bindings.tool) throw new Error('Tool steps are not available: no MCP connections are configured.');
    const c = cfg<{ connection: string; tool: string; arguments?: Record<string, unknown>; output: string }>(ctx.node);
    const r = await ctx.bindings.tool({ ...ctx.request, connectionId: c.connection, tool: c.tool, arguments: fieldsOf(ctx, c.arguments), approved: ctx.port === 'approved' });
    if (r.kind === 'needs-approval') return { port: null, park: askToRun(r.question, undefined, r.risk) };
    return { ...next, writes: { [c.output]: r.result } };
  },
};
