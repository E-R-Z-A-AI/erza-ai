import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through, words } from '../../shared.ts';

export const spec = defineSpec({
  type: 'file.write', category: 'data',
  config: z.strictObject({ projectId: z.string().min(1).max(100).optional(), folder: z.string().min(1).max(500), name: words, file: ExpressionSchema, overwrite: z.boolean().optional(), allowOutsideOutput: z.boolean().optional(), output: stateKey }),
  ports: (c) => (c.overwrite ? { in: ['in'], out: ['next', 'rejected'] } : through), writes: (c) => [c.output],
  help: { summary: 'Writes a file from the run into a project folder; it never replaces a file unless the step says so, which marks it as risky.', example: 'erza-output/report.md from state.report.' },
});
