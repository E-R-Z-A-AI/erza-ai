import { flowOf, type Expr } from '../../../engine/step-access.ts';
import { cfg, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const c = cfg<{ items: Expr; item: string; index?: string }>(ctx.node);
    const id = ctx.node.id;
    const each = (ctx.vars.each ??= {});
    if (ctx.port === 'in' || !each[id]) {
      const list = ctx.evaluate(c.items);
      if (!Array.isArray(list)) throw new Error(`${id}: items must evaluate to a list.`);
      const max = flowOf(ctx).limits.foreachMax;
      if (list.length > max) throw new Error(`${id}: the list has ${list.length} items; at most ${max} are allowed (ACC_WORKFLOW_FOREACH_MAX).`);
      each[id] = { items: list, next: 0 };
    }
    const held = each[id];
    if (held.next >= held.items.length) { delete each[id]; return { port: 'done' }; }
    const i = held.next++;
    return { port: 'body', writes: { [c.item]: held.items[i], ...(c.index ? { [c.index]: i } : {}) } };
  },
};
