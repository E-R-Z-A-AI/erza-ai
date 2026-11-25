import { z } from 'zod';
import { defineSpec, trigger } from '../../shared.ts';

export const spec = defineSpec({
  type: 'trigger.inbox', category: 'trigger',
  config: z.strictObject({ kinds: z.array(z.string().min(1).max(32)).min(1).max(10) }),
  ports: () => trigger, writes: () => [],
  help: { summary: 'Starts this workflow when a new item of the chosen kinds appears in the ERZA Inbox. The input is id, kind, title, detail and projectId.', example: 'Start a triage workflow for every new "health" item.' },
});
