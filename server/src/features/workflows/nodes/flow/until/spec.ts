import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.until', category: 'flow', loop: true,
  config: z.strictObject({ condition: ExpressionSchema, max: z.int().min(1).max(100), onMax: z.enum(['done', 'fail']).optional(), index: stateKey.optional() }),
  ports: () => ({ in: ['in', 'again'], out: ['body', 'done'] }), writes: (c) => (c.index ? [c.index] : []),
  help: { summary: 'Runs its body, then again, until the condition holds; it always stops after max rounds, failing the run unless onMax is done. The condition is checked after each round.', example: 'Revise the draft until state.review.score >= 8, at most 5 rounds.' },
});
