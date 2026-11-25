import { itemLabel } from '../../../engine/loop-item.ts';
import { openApproval, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: false,
  run: (ctx) => {
    const park = openApproval(ctx.node);
    const chars = ctx.bindings.dynamic?.limits.itemLabelChars;
    const label = (chars ? itemLabel(ctx, chars) : null) ?? ctx.run.item?.label ?? null;
    if (label) park.interrupt.question = `${park.interrupt.question} (${label})`;
    return { port: null, park };
  },
};
