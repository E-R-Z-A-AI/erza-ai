import { cfg, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const max = cfg<{ max: number }>(ctx.node).max;
    const id = ctx.node.id;
    if (ctx.port === 'in' || ctx.vars.loops[id] === undefined) ctx.vars.loops[id] = 0;
    if (ctx.vars.loops[id] < max) { ctx.vars.loops[id] += 1; return { port: 'body' }; }
    delete ctx.vars.loops[id];
    return { port: 'done' };
  },
};
