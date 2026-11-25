import { z } from 'zod';
import { AnswerFormatSchema, KnowledgeSchema, schemaProblem } from '../../../../../../../contracts/workflow-agent.ts';
import { defineSpec, longWords, stateKey } from '../../shared.ts';

export const spec = defineSpec({
  type: 'knowledge.answer', category: 'model',
  config: z.strictObject({ question: longWords, profileId: z.string().min(1), sources: z.array(KnowledgeSchema).max(20).optional(), topK: z.int().min(1).max(50).optional(), minScore: z.number().min(0).optional(), format: AnswerFormatSchema.optional(), output: stateKey, instructions: z.string().min(1).max(4_000).optional(), history: stateKey.optional(), contextTurns: z.int().min(0).max(50).optional() })
    .superRefine((c, ctx) => {
      if (c.format?.kind === 'structured') { const problem = schemaProblem(c.format.schema); if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['format', 'schema'] }); }
    }),
  ports: () => ({ in: ['in'], out: ['next'] }), writes: (c) => [c.output],
  help: { summary: 'Answers a question from your own knowledge (RAG): it finds the best passages in the projects or documents you choose, has a model answer only from them, and keeps the answer, whether it was found, and the citations (file, project and quote) in a state key. When nothing relevant turns up it says so and never makes an answer up. The answer is text, or typed fields you define.', example: 'Answer state.question from the product handbook, with the pages it came from.' },
});
