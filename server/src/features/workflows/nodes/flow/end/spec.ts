import { z } from 'zod';
import { defineSpec } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.end', category: 'flow', config: z.strictObject({}), ports: () => ({ in: ['in'], out: [] }), writes: () => [],
  help: { summary: 'Ends the run here.', example: 'The last step of every path.' },
});
