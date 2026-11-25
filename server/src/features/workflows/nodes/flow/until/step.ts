import { cfg, type StepExecutor } from '../../../engine/steps.ts';

type Expr = { lang: string; src: string };

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const c = cfg<{ condition: Expr; max: number; onMax?: 'done' | 'fail'; index?: string }>(ctx.node);
    const id = ctx.node.id;
    if (ctx.port === 'in' || ctx.vars.loops[id] === undefined) ctx.vars.loops[id] = 0;
    const ran = ctx.vars.loops[id];
    if (ran > 0 && ctx.evaluate(c.condition) === true) { delete ctx.vars.loops[id]; return { port: 'done' }; }
    if (ran >= c.max) {
      delete ctx.vars.loops[id];
      if ((c.onMax ?? 'fail') === 'fail') throw new Error(`${id}: the condition did not hold after ${c.max} rounds.`);
      return { port: 'done' };
    }
    ctx.vars.loops[id] = ran + 1;
    return { port: 'body', ...(c.index ? { writes: { [c.index]: ran } } : {}) };
  },
};
