import { z } from 'zod';
import { defineSpec, stateKey } from '../../shared.ts';
import { message } from '../message.ts';

export const spec = defineSpec({
  type: 'chat.reply_wait', category: 'human',
  config: z.strictObject({ ...message, output: stateKey, secret: z.string().min(1).max(64).optional(), timeout: z.strictObject({ amount: z.int().min(1), unit: z.enum(['seconds', 'minutes', 'hours', 'days']) }).optional() }),
  ports: () => ({ in: ['in'], out: ['next', 'timeout', 'human'] }), writes: (c) => [c.history, c.output],
  help: { summary: 'Sends a message to the person and waits for their next message, then goes on with it in a state key and added to the conversation. Put it in a loop for a chatbot. With a timeout (or the default one) it leaves by the timeout exit when nobody answers. It waits without a process, so it survives a restart. A webhook chat needs a secret to sign the messages. The human exit is taken when a Telegram visitor sends /human; leave it unwired and /human is read as text.', example: 'Ask "What would you like to know?" and carry on with what they type.' },
});
