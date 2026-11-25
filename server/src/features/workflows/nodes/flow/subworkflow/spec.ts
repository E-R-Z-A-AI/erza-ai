import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.subworkflow', category: 'flow',
  config: z.strictObject({ workflowId: z.union([z.string().min(1).max(100), ExpressionSchema]), inputs: z.record(z.string(), ExpressionSchema).optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Runs another published workflow of the same scope and waits for it; its final state is kept in a state key. A failed child fails this step.', example: 'Run "Review a repository" with the repository as input.' },
});
