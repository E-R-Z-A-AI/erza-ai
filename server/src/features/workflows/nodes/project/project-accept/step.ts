import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { projectOf, textOf } from '../shared.ts';
import { cardChange } from './decide.ts';

export const step: StepExecutor = {
  idempotent: false, step: 'project',
  run: async (ctx) => {
    const c = cfg<{ card?: unknown; output: string }>(ctx.node);
    const { project, projectId } = projectOf(ctx);
    if (!project.hostCheck) throw new Error('Checking cards on this computer is not available here.');
    const cardId = textOf(ctx, c.card, 'The card') ?? ctx.run.item?.cardId;
    if (!cardId) throw new Error('This run has no card; name one.');
    const check = await project.hostCheck({ runId: ctx.run.id, projectId, cardId });
    const change = cardChange(check);
    if (change) await project.changeCard({ runId: ctx.run.id, projectId, cardId, ...change });
    return { ...next, writes: { [c.output]: check } };
  },
};
