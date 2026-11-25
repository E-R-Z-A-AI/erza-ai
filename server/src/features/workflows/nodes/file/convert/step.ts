import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { filesOf } from '../shared.ts';

type Pair = 'csv>json' | 'json>csv' | 'json>md' | 'html>md' | 'md>txt' | 'xlsx>csv';

export const step: StepExecutor = {
  idempotent: true, step: 'file',
  run: async (ctx) => {
    const c = cfg<{ pair: Pair; source: { lang: string; src: string }; as?: 'value' | 'file'; name?: string; sheet?: string; output: string }>(ctx.node);
    const source = ctx.evaluate(c.source) as never;
    const out = await filesOf(ctx).convert({ scope: ctx.run.scope, pair: c.pair, source, as: c.as ?? 'value', ...(c.name ? { name: c.name } : {}), ...(c.sheet ? { sheet: c.sheet } : {}), origin: { source: 'step', runId: ctx.run.id, nodeId: ctx.node.id }, signal: ctx.signal });
    return { ...next, writes: { [c.output]: out } };
  },
};
