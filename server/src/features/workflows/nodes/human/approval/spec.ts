import { z } from 'zod';
import { defineSpec, stateKey } from '../../shared.ts';

export const spec = defineSpec({
  type: 'human.approval', category: 'human',
  config: z.strictObject({ message: z.string().min(1).max(2_000), output: stateKey.optional() }),
  ports: () => ({ in: ['in'], out: ['approved', 'rejected'] }), writes: (c) => (c.output ? [c.output] : []),
  help: { summary: 'Waits for a person to approve or reject, with an optional note kept in state.', example: 'You approve the draft before it goes to review.' },
});
