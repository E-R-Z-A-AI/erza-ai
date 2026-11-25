import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { filesOf, nameOf, projectOf } from '../shared.ts';

export const step: StepExecutor = {
  idempotent: true, step: 'file',
  run: async (ctx) => {
    const c = cfg<{ projectId?: string; folder: string; name: unknown; output: string }>(ctx.node);
    const ref = await filesOf(ctx).project.read({ scope: ctx.run.scope, projectId: projectOf(ctx, c.projectId), folder: c.folder, name: nameOf(ctx, c.name) }, ctx.run.id, ctx.node.id);
    return { ...next, writes: { [c.output]: ref } };
  },
};
