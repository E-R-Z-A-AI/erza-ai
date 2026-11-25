import { cfg, fieldOf, next, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: true, step: 'browser',
  run: async (ctx) => {
    const browser = ctx.bindings.browser;
    if (!browser) throw new Error('The browser is not available here: it is switched off.');
    const c = cfg<{ url: unknown; waitFor?: string; extract: 'text' | 'links' | 'snapshot'; screenshot?: boolean; timeoutMs?: number; output: string }>(ctx.node);
    if (c.screenshot && !ctx.bindings.files) throw new Error('A screenshot is kept in the file store, which is not available here.');
    const f = fieldOf(ctx, c.url);
    const url = 'literal' in f ? f.literal : String(f.value ?? '');
    if (/\{\{\s*secret\./i.test(url)) throw new Error('A browser address takes no secret.');
    const { scope, projectId, runId, nodeId } = ctx.request;
    const page = await browser({ scope, projectId, runId, nodeId, url, extract: c.extract, screenshot: c.screenshot === true, ...(c.waitFor ? { waitFor: c.waitFor } : {}), ...(c.timeoutMs ? { timeoutMs: c.timeoutMs } : {}) }, ctx.signal);
    const { screenshot, ...seen } = page;
    if (!c.screenshot) return { ...next, writes: { [c.output]: seen } };
    if (!screenshot) throw new Error('The browser took no screenshot.');
    const file = await ctx.bindings.files!.put(scope, 'screenshot.jpg', 'image/jpeg', new Response(new Uint8Array(screenshot)).body!, { source: 'step', runId, nodeId });
    return { ...next, writes: { [c.output]: { ...seen, screenshot: file } } };
  },
};
