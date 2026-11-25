import { z } from 'zod';
import { defineSpec, stateKey } from '../../shared.ts';
import { Value } from '../values.ts';

export const spec = defineSpec({
  type: 'service.action', category: 'tool',
  config: z.strictObject({
    connection: z.string().max(64), service: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/), action: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
    input: z.record(z.string().min(1).max(128), Value).optional(), output: stateKey,
  }),
  ports: () => ({ in: ['in'], out: ['next', 'rejected'] }), writes: (c) => [c.output],
  help: { summary: 'Runs one action of a service you connected in Apps (Gmail, Slack, GitHub and more). ERZA adds the sign-in; the token never appears in the workflow. An action that sends, deletes or shares asks you first.', example: 'Post state.summary to a Slack channel with your Slack connection.' },
});
