import { askToRun, cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { fileRefOf, filesOf, nameOf, projectOf } from '../shared.ts';

export const step: StepExecutor = {
  idempotent: false, step: 'file',
  run: async (ctx) => {
    const c = cfg<{ projectId?: string; folder: string; name: unknown; file: { lang: string; src: string }; overwrite?: boolean; allowOutsideOutput?: boolean; output: string }>(ctx.node);
    const projectId = projectOf(ctx, c.projectId);
    const name = nameOf(ctx, c.name);
    // Replacing a file can lose work: a person approves it first, every run, attended or not.
    if (c.overwrite && ctx.port !== 'approved') return { port: null, park: askToRun(`Save ${c.folder}/${name} in project ${projectId}, replacing the file there if one exists?`, undefined, 'delete') };
    const done = await filesOf(ctx).project.write({ scope: ctx.run.scope, projectId, folder: c.folder, name, file: fileRefOf(ctx.evaluate(c.file)), overwrite: c.overwrite === true, attended: ctx.run.attended, ...(c.allowOutsideOutput ? { allowOutsideOutput: true } : {}) });
    return { ...next, writes: { [c.output]: done } };
  },
};
