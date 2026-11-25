import { cfg, type StepExecutor } from '../../../engine/steps.ts';
import { said, type ReplyConfig } from '../said.ts';

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => { const c = cfg<ReplyConfig>(ctx.node); return { port: 'next', writes: { [c.history]: said(ctx, c).history } }; },
};
