import { z } from 'zod';
import { defineSpec } from '../../shared.ts';

export const spec = defineSpec({
  type: 'trigger.service', category: 'trigger',
  config: z.strictObject({ connection: z.string().max(64), service: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/), trigger: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/) }),
  ports: () => ({ in: [], out: ['next'] }), writes: () => [],
  help: { summary: 'Starts the workflow when something happens in a connected service: a signed delivery from the service, or a new item found by ERZA checking on an interval. The event or item is available as inputs.body.', example: 'Start when a new email reaches the inbox of your Gmail connection.' },
});
