import { z } from 'zod';
import { defineSpec, stateKey, trigger } from '../../shared.ts';

export const spec = defineSpec({
  type: 'trigger.chat', category: 'trigger', config: z.strictObject({ reply: stateKey }), ports: () => trigger, writes: () => [],
  help: { summary: 'Starts this workflow when you send it a message from ERZA\'s chat. The input is message; what the state key you name holds when the run ends is the reply.', example: 'A "Release helper" you can message: "what is blocking the release?"' },
});
