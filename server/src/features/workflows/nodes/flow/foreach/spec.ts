import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.foreach', category: 'flow', config: z.strictObject({ items: ExpressionSchema, item: stateKey, index: stateKey.optional() }), loop: true,
  ports: () => ({ in: ['in', 'again'], out: ['body', 'done'] }), writes: (c) => [c.item, ...(c.index ? [c.index] : [])],
  help: { summary: 'Goes through a list in state one item at a time: each item is put in a state key, the body runs, then its path comes back to again.', example: 'For each repository in state.repos, run the review steps.' },
});
