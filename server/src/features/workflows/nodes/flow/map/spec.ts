import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';
import { readyRules } from '../../project/board-ready/spec.ts';

const workflowRef = z.union([z.string().min(1).max(100), ExpressionSchema]);

export const spec = defineSpec({
  type: 'flow.map', category: 'flow', roots: ['item', 'index'],
  config: z.strictObject({
    items: ExpressionSchema, workflowId: workflowRef, input: z.record(z.string(), ExpressionSchema).optional(), output: stateKey, errors: stateKey.optional(),
    concurrency: z.int().min(1).max(100).optional(), onItemError: z.enum(['fail-fast', 'collect-errors']).optional(),
    label: ExpressionSchema.optional(), itemsKey: stateKey.optional(), card: ExpressionSchema.optional(), writes: ExpressionSchema.optional(),
    refill: z.strictObject({ from: z.literal('board.ready'), config: z.strictObject(readyRules).optional() }).optional(),
  }),
  ports: () => through, writes: (c) => [c.output, ...(c.errors ? [c.errors] : []), ...(c.itemsKey ? [c.itemsKey] : [])],
  help: { summary: 'Runs another workflow once for each item of a list, a few at a time, and keeps the results in the order of the list. You choose whether a failed item stops the rest or is listed while the others go on. Each item can have a name, a board card it works on and the files it may change. With refill, a freed place takes the next ready card of the board in the same run.', example: 'For each repository in state.repos run "Review a repository", 3 at a time.' },
});
