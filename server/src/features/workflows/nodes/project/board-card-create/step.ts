import { z } from 'zod';
import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { projectOf, textOf, valueOf } from '../shared.ts';

const Entry = z.strictObject({ title: z.string().min(1), description: z.string().optional(), labels: z.array(z.string()).optional(), criteria: z.array(z.string()).optional(), spec: z.string().optional(), key: z.string().min(1).max(200) });

export const step: StepExecutor = {
  idempotent: false, step: 'project',
  run: async (ctx) => {
    const c = cfg<{ cards: unknown; status?: 'backlog' | 'todo'; parent?: unknown; output: string }>(ctx.node);
    const { project, projectId } = projectOf(ctx);
    const parsed = z.array(Entry).safeParse(valueOf(ctx, c.cards));
    if (!parsed.success) throw new Error(`The cards are not a list of { title, key } entries: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'cards'}: ${i.message}`).join('; ')}`);
    const keys = parsed.data.map((e) => e.key);
    if (new Set(keys).size !== keys.length) throw new Error('Two cards have the same key.');
    const parent = textOf(ctx, c.parent, 'The parent card');
    const made = await project.createCards({ runId: ctx.run.id, workflowId: ctx.run.workflowId, projectId, status: c.status ?? 'backlog', ...(parent ? { parent } : {}), cards: parsed.data });
    return { ...next, writes: { [c.output]: made } };
  },
};
