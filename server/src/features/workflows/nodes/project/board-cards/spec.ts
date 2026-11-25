import { z } from 'zod';
import { CARD_STATUSES } from '../../../../../../../contracts/board.ts';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'board.cards', category: 'project',
  config: z.strictObject({ status: z.array(z.enum(CARD_STATUSES)).optional(), label: z.string().max(60).optional(), parent: z.union([z.string(), ExpressionSchema]).optional(), blocked: z.boolean().optional(), limit: z.int().min(1).optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Reads the cards of the run\'s project board, filtered by status, label, parent or blocked.', example: 'state.cards = the cards in To do with the label api.' },
});
