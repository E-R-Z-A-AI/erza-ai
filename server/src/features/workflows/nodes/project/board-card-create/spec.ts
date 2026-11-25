import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'board.card.create', category: 'project',
  config: z.strictObject({ cards: ExpressionSchema, status: z.enum(['backlog', 'todo']).optional(), parent: z.union([z.string(), ExpressionSchema]).optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Makes cards on the run\'s project board in Backlog or To do, one per key; a key this workflow already used makes none.', example: 'One card per task the planner extracted, keyed by the task.' },
});
