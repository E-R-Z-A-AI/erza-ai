import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey } from '../../shared.ts';

// No 3xx: a reply never redirects, so it never carries a Location header.
const status = z.int().min(200).max(599).refine((s) => s < 300 || s >= 400, 'a reply status is 200-299, 400-499 or 500-599; redirects are not allowed');

export const RespondConfig = z.strictObject({
  status: status.default(200),
  contentType: z.enum(['json', 'text']).default('json'),
  body: z.union([z.string().max(20_000), ExpressionSchema]).optional(),
  output: stateKey.default('webhook_reply'),
});
export type RespondConfig = z.infer<typeof RespondConfig>;

export const spec = defineSpec({
  type: 'webhook.respond', category: 'tool', config: RespondConfig,
  ports: () => ({ in: ['in'], out: ['next'] }), writes: (c) => [c.output],
  help: { summary: 'Sends a status and a body back to the caller of a webhook that waits for the reply, then goes on. Only the status, JSON or plain text, and the body you give are sent; never the run\'s state or any header.', example: 'Reply 200 with { "ok": true, "id": state.order_id } to the shop that called.' },
});
