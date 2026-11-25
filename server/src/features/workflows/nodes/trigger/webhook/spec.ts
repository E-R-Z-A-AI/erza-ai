import { z } from 'zod';
import { defineSpec } from '../../shared.ts';
import { SECRET_NAME } from '../../tool/secret-ref.ts';

const NAME = z.string().regex(SECRET_NAME, 'the name of a secret in the vault');

// Saved { secret } configs read as signed POST webhooks; the route applies this schema to the raw config.
export const WebhookConfig = z.strictObject({
  mode: z.enum(['signed', 'token', 'service']).default('signed'),
  secret: NAME.optional(),
  methods: z.array(z.enum(['POST', 'GET'])).min(1).default(['POST']),
  tokenIn: z.enum(['header', 'query']).default('header'),
  connection: z.string().max(64).optional(),
  hook: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/).optional(),
  reply: z.enum(['accepted', 'wait']).default('accepted'),
  waitMs: z.int().min(100).optional(),
  exposure: z.enum(['local', 'token']).default('local'),
}).refine((c) => (c.mode === 'service' ? !!c.connection && !!c.hook : !!c.secret), 'signed and token need a secret; service needs a connection and a hook')
  .refine((c) => c.exposure === 'local' || c.mode === 'token', 'only token mode may be exposed beyond this computer')
  .refine((c) => c.tokenIn === 'header' || c.mode === 'token', 'tokenIn applies to token mode');
export type WebhookConfig = z.infer<typeof WebhookConfig>;
export const usesV2 = (c: WebhookConfig) => c.mode !== 'signed' || c.methods.includes('GET') || c.reply === 'wait' || c.exposure !== 'local';

export const spec = defineSpec({
  type: 'trigger.webhook', category: 'trigger', config: WebhookConfig,
  ports: () => ({ in: [], out: ['next'] }), writes: () => [],
  help: { summary: 'Starts the workflow when an HTTP call arrives: signed with a secret (the default), carrying a token, or signed the way a connected service signs. The body is inputs.body and the query is inputs.query.', example: 'GitHub posts a push event, signed with the secret GITHUB_HOOK.' },
});
