import { z } from 'zod';
import { defineSpec } from '../../shared.ts';

export const spec = defineSpec({
  type: 'trigger.manual', category: 'trigger', config: z.strictObject({}), ports: () => ({ in: [], out: ['next'] }), writes: () => [],
  help: { summary: 'Starts the workflow when you run it, with its inputs.', example: 'Run it from the workflow page with a title as input.' },
});
