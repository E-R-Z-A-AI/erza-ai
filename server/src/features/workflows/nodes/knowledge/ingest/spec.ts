import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'knowledge.ingest', category: 'knowledge',
  config: z.strictObject({ source: z.union([ExpressionSchema, z.url({ protocol: /^https?$/ })]), projectId: z.string().min(1).max(100), as: z.enum(['markdown', 'original']).default('markdown'), wait: z.boolean().optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Adds a file or a web page to a project\'s documents, as Markdown by default, and has the document index read it.', example: 'The uploaded PDF goes into the Research project\'s documents.' },
});
