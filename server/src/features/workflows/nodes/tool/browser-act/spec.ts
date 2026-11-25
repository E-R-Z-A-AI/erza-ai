import { z } from 'zod';
import { defineSpec, stateKey } from '../../shared.ts';
import { TextOrExpression } from '../values.ts';

const Target = z.strictObject({ role: z.string().min(1).max(40).optional(), name: z.string().min(1).max(200).optional(), label: z.string().min(1).max(200).optional(), text: z.string().min(1).max(200).optional() })
  .refine((t) => [t.role, t.label, t.text].filter(Boolean).length === 1 && (!t.name || t.role), 'name an element by one of role (with an optional name), label or text');

export const Action = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('click'), target: Target }),
  z.strictObject({ do: z.literal('type'), target: Target, text: TextOrExpression, submit: z.boolean().optional() }),
  z.strictObject({ do: z.literal('select'), target: Target, values: z.array(z.string().min(1).max(200)).min(1).max(20) }),
  z.strictObject({ do: z.literal('press'), key: z.string().min(1).max(32) }),
]);

export const spec = defineSpec({
  type: 'browser.act', category: 'tool',
  config: z.strictObject({
    url: TextOrExpression, profile: z.string().min(1).max(60).optional(), actions: z.array(Action).min(1).max(50),
    waitFor: z.string().max(200).optional(), extract: z.enum(['text', 'links', 'snapshot']).optional(), output: stateKey,
  }),
  ports: () => ({ in: ['in'], out: ['next', 'rejected'] }), writes: (c) => [c.output],
  help: { summary: 'Opens a web page in the browser, clicks, types and chooses on it, then keeps the page (address, title, status, content) in a state key. Paying, sending personal data, posting, and acting where a saved profile is signed in wait for your approval in the Inbox, one action per step. A saved profile signs the browser in, and naming one asks you again when you publish.', example: 'Open the order page with the profile "Shop", click "Track order", and keep its text.' },
});
