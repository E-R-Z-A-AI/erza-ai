import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { projectOf } from '../shared.ts';

export const step: StepExecutor = {
  idempotent: true, step: 'project',
  run: async (ctx) => {
    const c = cfg<{ states?: string[]; scope?: string; output: string }>(ctx.node);
    const { project, projectId } = projectOf(ctx);
    const tasks = await project.kitTasks(projectId, { ...(c.states ? { states: c.states } : {}), ...(c.scope ? { scope: c.scope } : {}) });
    return { ...next, writes: { [c.output]: tasks } };
  },
};
