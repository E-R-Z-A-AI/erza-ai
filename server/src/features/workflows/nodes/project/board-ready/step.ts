import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { projectOf } from '../shared.ts';

export const step: StepExecutor = {
  idempotent: true, step: 'project',
  run: async (ctx) => {
    const c = cfg<{ undeclared?: 'alone' | 'parallel'; dependsOn?: 'done' | 'integrated'; max?: number; output: string }>(ctx.node);
    const { project, projectId } = projectOf(ctx);
    if (!project.ready) throw new Error('Picking ready cards is not available on this computer.');
    const wave = await project.ready({ runId: ctx.run.id, projectId, ...(c.undeclared ? { undeclared: c.undeclared } : {}), ...(c.dependsOn ? { dependsOn: c.dependsOn } : {}), ...(c.max ? { max: c.max } : {}) });
    return { ...next, writes: { [c.output]: wave } };
  },
};
