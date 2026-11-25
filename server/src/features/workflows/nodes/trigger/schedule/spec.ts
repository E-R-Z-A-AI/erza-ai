import { z } from 'zod';
import { defineSpec } from '../../shared.ts';

export const spec = defineSpec({
  type: 'trigger.schedule', category: 'trigger', config: z.strictObject({}), ports: () => ({ in: [], out: ['next'] }), writes: () => [],
  help: { summary: 'Starts the workflow on a schedule: add a schedule with the "workflow" job in Schedules and choose this workflow.', example: 'Every weekday at 08:00, collect the overnight failures.' },
});
