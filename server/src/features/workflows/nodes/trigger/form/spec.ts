import { z } from 'zod';
import { defineSpec } from '../../shared.ts';
import { SECRET_NAME } from '../../tool/secret-ref.ts';

export const FormConfig = z.strictObject({
  title: z.string().min(1).max(120),
  submitLabel: z.string().min(1).max(40).default('Send'),
  thanks: z.string().max(500).default('Thank you. Your answer was received.'),
  access: z.enum(['local', 'token']).default('local'),
  secret: z.string().regex(SECRET_NAME, 'the name of a secret in the vault').optional(),
  exposure: z.enum(['local', 'token']).default('local'),
}).refine((c) => c.access === 'token' || c.exposure === 'local', 'a form is exposed only with token access')
  .refine((c) => c.access === 'local' || !!c.secret, 'token access needs a secret');
export type FormConfig = z.infer<typeof FormConfig>;

export const spec = defineSpec({
  type: 'trigger.form', category: 'trigger', config: FormConfig,
  ports: () => ({ in: [], out: ['next'] }), writes: () => [],
  help: { summary: 'Starts the workflow when someone sends a form ERZA builds from the workflow\'s inputs. The answers are inputs.body. With token access the address carries a secret, and only then can it be reached through a tunnel.', example: 'A leave request form with name, dates and a reason.' },
});
