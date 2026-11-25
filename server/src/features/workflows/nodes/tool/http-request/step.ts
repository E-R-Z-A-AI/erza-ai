import { cfg, fieldOf, fieldsOf, next, type StepExecutor } from '../../../engine/steps.ts';
import { fileRefOf } from '../../file/shared.ts';

export const step: StepExecutor = {
  idempotent: false, step: 'http', idempotentFor: (node) => ['GET', 'HEAD'].includes(cfg<{ method: string }>(node).method),
  run: async (ctx) => {
    if (!ctx.bindings.http) throw new Error('HTTP steps are not available here.');
    const c = cfg<{ method: string; url: unknown; headers?: Record<string, unknown>; body?: unknown; timeoutMs?: number; allowErrors?: boolean; output: string; save?: { maxBytes?: number; name?: string }; upload?: { file: { lang: string; src: string }; as: 'raw' | 'multipart'; field?: string } }>(ctx.node);
    if ((c.save || c.upload) && !ctx.bindings.files) throw new Error('Files are not available here.');
    const upload = c.upload ? { file: fileRefOf(ctx.evaluate(c.upload.file), 'The upload'), as: c.upload.as, ...(c.upload.field ? { field: c.upload.field } : {}) } : undefined;
    const out = await ctx.bindings.http({ ...ctx.request, method: c.method, url: fieldOf(ctx, c.url), headers: fieldsOf(ctx, c.headers), ...(c.body === undefined ? {} : { body: fieldOf(ctx, c.body) }), ...(c.timeoutMs ? { timeoutMs: c.timeoutMs } : {}), ...(c.save ? { save: c.save } : {}), ...(upload ? { upload } : {}) });
    if (!out.ok && !c.allowErrors) throw new Error(`The server answered ${out.status}.`);
    return { ...next, writes: { [c.output]: out } };
  },
};
