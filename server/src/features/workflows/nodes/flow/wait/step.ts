import { cfg, type Outcome, type NodeContext, type StepExecutor } from '../../../engine/steps.ts';
import { DURATION_UNITS_MS, parkFor } from '../../../engine/waits.ts';

type Expr = { lang: string; src: string };

function dueTime(ctx: NodeContext): number {
  const c = cfg<{ duration?: { amount: number; unit: keyof typeof DURATION_UNITS_MS }; until?: Expr }>(ctx.node);
  if (c.duration) return Date.now() + c.duration.amount * DURATION_UNITS_MS[c.duration.unit];
  const v = ctx.evaluate(c.until!);
  const at = typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN;
  if (!Number.isFinite(at)) throw new Error(`${ctx.node.id}: until must evaluate to a time (an ISO date text or milliseconds).`);
  return at;
}

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx): Outcome => {
    const at = dueTime(ctx);
    return { port: null, park: parkFor(`Waiting until ${new Date(at).toISOString()}.`, { kind: 'timer' }, at) };
  },
};
