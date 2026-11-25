import { z } from 'zod';
import { defineSpec, stateKey } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.wait_event', category: 'flow',
  config: z.strictObject({
    secret: z.string().min(1).max(64), output: stateKey, urlOutput: stateKey.optional(),
    timeout: z.strictObject({ amount: z.int().min(1), unit: z.enum(['seconds', 'minutes', 'hours', 'days']) }).optional(),
  }),
  ports: () => ({ in: ['in'], out: ['next', 'timeout'] }), writes: (c) => [c.output, ...(c.urlOutput ? [c.urlOutput] : [])],
  help: { summary: 'Parks the run until a signed call arrives at its resume address (signed like a webhook, with the secret you name), then keeps the call\'s body in a state key. With a timeout it goes down the timeout port when the time passes. It survives a restart.', example: 'Wait up to 2 days for the payment service to call back.' },
});
