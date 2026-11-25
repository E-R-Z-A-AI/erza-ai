import { cfg, type StepExecutor } from '../../../engine/steps.ts';

export interface WebhookReply { status: number; contentType: 'json' | 'text'; body: unknown }

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const c = cfg<{ status?: number; contentType?: 'json' | 'text'; body?: unknown; output?: string }>(ctx.node);
    const cap = ctx.bindings.replyBytes;
    if (cap === undefined) throw new Error('No webhook caller can receive a reply here.');
    const raw = c.body && typeof c.body === 'object' ? ctx.evaluate(c.body as { lang: string; src: string }) : (c.body ?? null);
    const contentType = c.contentType ?? 'json';
    const body = contentType === 'text' ? (raw === null ? '' : typeof raw === 'string' ? raw : JSON.stringify(raw)) : raw;
    const bytes = Buffer.byteLength(contentType === 'text' ? (body as string) : JSON.stringify(body ?? null));
    if (bytes > cap) throw new Error(`The reply body is ${bytes} bytes, more than the ${cap} allowed (ACC_WORKFLOW_WEBHOOK_REPLY_BODY_BYTES).`);
    const reply: WebhookReply = { status: c.status ?? 200, contentType, body };
    return { port: 'next', writes: { [c.output ?? 'webhook_reply']: reply } };
  },
};
