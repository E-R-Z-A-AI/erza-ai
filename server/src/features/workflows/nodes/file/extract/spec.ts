import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'file.extract', category: 'data',
  config: z.strictObject({ file: ExpressionSchema, format: z.enum(['text', 'markdown', 'json']).default('markdown'), sheet: z.string().min(1).max(100).optional(), ocr: z.boolean().optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Reads the text of a file (PDF, Word, Excel, PowerPoint, HTML, Markdown, CSV, text) as untrusted text with a fenced copy for prompts.', example: 'state.contract = text of the uploaded PDF; use state.contract.fenced in a prompt.' },
});
