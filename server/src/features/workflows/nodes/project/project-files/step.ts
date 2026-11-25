import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { projectOf, textOf } from '../shared.ts';

export const step: StepExecutor = {
  idempotent: true, step: 'project',
  run: async (ctx) => {
    const c = cfg<{ folder: string; pattern?: string; exclude?: string[]; changedSince?: unknown; output: string }>(ctx.node);
    const { project, projectId } = projectOf(ctx);
    const changedSince = textOf(ctx, c.changedSince, '"Changed since"');
    const files = await project.files(projectId, { folder: c.folder, ...(c.pattern ? { pattern: c.pattern } : {}), ...(c.exclude?.length ? { exclude: c.exclude } : {}), ...(changedSince ? { changedSince } : {}) });
    return { ...next, writes: { [c.output]: files } };
  },
};
