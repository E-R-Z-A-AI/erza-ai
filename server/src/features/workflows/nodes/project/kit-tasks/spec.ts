import { z } from 'zod';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'kit.tasks', category: 'project',
  config: z.strictObject({ states: z.array(z.string().max(32)).max(10).optional(), scope: z.string().regex(/^S-\d{3}$/).optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Reads the kit tasks of the run\'s project with their state, the files they write, what they need and their checks; it runs nothing.', example: 'state.tasks = the open tasks of S-012.' },
});
