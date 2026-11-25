import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';
import { TextOrExpression } from '../values.ts';

export const spec = defineSpec({
  type: 'http.request', category: 'tool',
  config: z.strictObject({
    method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']), url: TextOrExpression, headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/, 'a header name'), TextOrExpression).optional(),
    body: TextOrExpression.optional(), timeoutMs: z.int().min(100).optional(), allowErrors: z.boolean().optional(), output: stateKey,
    save: z.strictObject({ maxBytes: z.int().min(1).optional(), name: z.string().min(1).max(255).optional() }).optional(),
    upload: z.strictObject({ file: ExpressionSchema, as: z.enum(['raw', 'multipart']), field: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional() }).optional(),
  }).refine((c) => !(c.body !== undefined && (c.method === 'GET' || c.method === 'HEAD')), { message: 'GET and HEAD carry no body', path: ['body'] })
    .refine((c) => !(c.upload && (c.body !== undefined || c.method === 'GET' || c.method === 'HEAD')), { message: 'an upload is the body, so it takes no other body and no GET or HEAD', path: ['upload'] })
    .refine((c) => typeof c.url !== 'string' || /^(https?:\/\/|\{\{\s*secret\.)/i.test(c.url), { message: 'the address starts with http:// or https://', path: ['url'] }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Sends one HTTP request and keeps the answer (status, headers, body) in a state key. Write a key as {{secret.NAME}} and it is read from the vault when the step runs. A body written as JSON text (starting with { or [) has {{ }} values escaped inside its quoted strings, so quotes, line breaks and Arabic text stay valid JSON; a value placed outside quotes is written as it is, so put {{ }} inside quotes for text.', example: 'POST the summary to your webhook with the header Authorization: Bearer {{secret.HOOK_KEY}}.' },
});
