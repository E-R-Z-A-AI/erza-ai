import { z } from 'zod';
import { defineSpec, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.join', category: 'flow', config: z.strictObject({ wait: z.enum(['all', 'any']) }), ports: () => through, writes: () => [],
  help: { summary: 'Waits for all its incoming branches, or for the first one.', example: 'Wait for both reviews before the card moves.' },
});
