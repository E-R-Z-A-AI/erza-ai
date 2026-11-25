import { z } from 'zod';
import { defineSpec, stateKey } from '../../shared.ts';

export const FormPageConfig = z.strictObject({
  title: z.string().min(1).max(120),
  fields: z.record(z.string().regex(/^[a-z][\w]{0,63}$/), z.record(z.string(), z.unknown())),
  required: z.array(z.string()).optional(),
  submitLabel: z.string().min(1).max(40).default('Send'),
  output: stateKey,
  timeout: z.strictObject({ amount: z.int().min(1), unit: z.enum(['minutes', 'hours', 'days']) }).optional(),
});
export type FormPageConfig = z.infer<typeof FormPageConfig>;

export const spec = defineSpec({
  type: 'form.page', category: 'human', config: FormPageConfig,
  ports: () => ({ in: ['in'], out: ['next', 'timeout'] }), writes: (c) => [c.output],
  help: { summary: 'Shows the person who sent the form a further page and waits for it; the answers are kept in a state key. With a timeout it goes down the timeout port when the time passes.', example: 'After the request form, ask for the manager\'s email.' },
});
