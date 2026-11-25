import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { AnswerFormatSchema, schemaProblem } from '../../../../../../../contracts/workflow-agent.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

const MAX_ATTACHMENTS = 20;

export const spec = defineSpec({
  type: 'model.call', category: 'model',
  config: z.strictObject({
    profileId: z.string().min(1), prompt: z.string().min(1).max(20_000), output: stateKey, attachments: z.array(ExpressionSchema).max(MAX_ATTACHMENTS).optional(),
    // Tried in order, only when a provider fails; each must pass the policy gate on its own.
    fallbackProfileIds: z.array(z.string().min(1)).max(10).optional(),
    format: AnswerFormatSchema.optional(),
  }).superRefine((c, ctx) => {
    if (c.format?.kind === 'structured') { const problem = schemaProblem(c.format.schema); if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['format', 'schema'] }); }
  }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Calls a model on an API provider profile and keeps its answer in a state key; it needs no installed agent. With a structured format the answer is checked against a JSON Schema and kept as an object; with fallback profiles another is tried when a provider fails.', example: 'Summarise the draft into state.summary.' },
});
