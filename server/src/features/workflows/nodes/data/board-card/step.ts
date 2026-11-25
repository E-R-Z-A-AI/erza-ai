import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import type { CardMove } from '../../../engine/project-port.ts';
import { projectOf, textOf } from '../../project/shared.ts';
import { migrate } from './spec.ts';

export const step: StepExecutor = {
  idempotent: false, step: 'project',
  run: async (ctx) => {
    const c = migrate(cfg<unknown>(ctx.node)) as { card?: unknown; status?: CardMove; reason?: unknown; comment?: unknown };
    const { project, projectId } = projectOf(ctx);
    const cardId = textOf(ctx, c.card, 'The card') ?? ctx.run.item?.cardId;
    if (!cardId) throw new Error('This run has no card; name one.');
    const reason = textOf(ctx, c.reason, 'The reason');
    const comment = textOf(ctx, c.comment, 'The comment');
    await project.changeCard({ runId: ctx.run.id, projectId, cardId, ...(c.status ? { status: c.status } : {}), ...(reason ? { reason } : {}), ...(comment ? { comment } : {}) });
    return next;
  },
};
