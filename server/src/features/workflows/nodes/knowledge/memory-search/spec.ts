import { z } from 'zod';
import { defineSpec, hitLimit, stateKey, through, words } from '../../shared.ts';

export const spec = defineSpec({
  type: 'memory.search', category: 'data', config: z.strictObject({ query: words, output: stateKey, limit: hitLimit }), ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Finds the memories that share words with the query and keeps them in a state key.', example: 'Look up what was decided about releases.' },
});
