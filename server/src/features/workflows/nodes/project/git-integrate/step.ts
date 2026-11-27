import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import type { IntegrateMode } from '../../../engine/project-port.ts';
import { projectOf, textOf } from '../shared.ts';

export const step: StepExecutor = {
  // Merging a branch already inside the run's branch changes nothing; only undo is not repeatable.
  idempotent: false, idempotentFor: (node) => cfg<{ mode?: IntegrateMode }>(node).mode !== 'undo', step: 'project',
  run: async (ctx) => {
    const c = cfg<{ branch: unknown; mode?: IntegrateMode; output: string }>(ctx.node);
    const { project, projectId } = projectOf(ctx);
    if (!project.integrate) throw new Error('Merging item branches is not available on this computer.');
    const branch = textOf(ctx, c.branch, 'The branch');
    if (!branch) throw new Error('Name the item\'s branch or run.');
    const out = await project.integrate({ runId: ctx.run.id, projectId, branch, mode: c.mode ?? 'check' });
    return { ...next, writes: { [c.output]: out } };
  },
};
