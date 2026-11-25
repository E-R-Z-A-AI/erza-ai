import { z } from 'zod';
import { defineSpec } from '../../shared.ts';
import { message } from '../message.ts';

export const spec = defineSpec({
  type: 'chat.reply', category: 'human', config: z.strictObject(message),
  ports: () => ({ in: ['in'], out: ['next'] }), writes: (c) => [c.history],
  help: { summary: 'Sends a message to the person in this conversation and goes straight on; it does not wait for an answer. The conversation is kept in a state key, and the run view shows it. Only for workflows that start from a chat message or a webhook.', example: 'Tell the person "Looking that up now" before a long search.' },
});
