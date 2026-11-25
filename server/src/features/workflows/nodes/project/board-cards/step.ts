import type { CardStatus } from '../../../../../../../contracts/board.ts';
import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { projectOf, textOf } from '../shared.ts';

export const step: StepExecutor = {
  idempotent: true, step: 'project',
  run: async (ctx) => {
    const c = cfg<{ status?: CardStatus[]; label?: string; parent?: unknown; blocked?: boolean; limit?: number; output: string }>(ctx.node);
    const { project, projectId } = projectOf(ctx);
    const parent = textOf(ctx, c.parent, 'The parent card');
    const cards = await project.cards(projectId, { ...(c.status ? { status: c.status } : {}), ...(c.label ? { label: c.label } : {}), ...(parent ? { parent } : {}), ...(c.blocked === undefined ? {} : { blocked: c.blocked }), ...(c.limit ? { limit: c.limit } : {}) });
    return { ...next, writes: { [c.output]: cards } };
  },
};
