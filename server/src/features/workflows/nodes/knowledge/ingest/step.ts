import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { fileRefOf, filesOf } from '../../file/shared.ts';

// A web address is fetched through the HTTP step's own binding, with its egress rules; there is no second fetch.
export const step: StepExecutor = {
  idempotent: false, step: 'file',
  run: async (ctx) => {
    const c = cfg<{ source: string | { lang: string; src: string }; projectId: string; as?: 'markdown' | 'original'; wait?: boolean; output: string }>(ctx.node);
    const files = filesOf(ctx);
    let file;
    if (typeof c.source === 'string') {
      if (!ctx.bindings.http) throw new Error('HTTP steps are not available here.');
      const got = await ctx.bindings.http({ ...ctx.request, method: 'GET', url: { literal: c.source }, headers: {}, save: {} });
      if (!got.ok) throw new Error(`The server answered ${got.status}.`);
      file = fileRefOf(got.body, 'The download');
    } else file = fileRefOf(ctx.evaluate(c.source));
    const out = await files.ingest({ scope: ctx.run.scope, projectId: c.projectId, file, as: c.as ?? 'markdown', ...(c.wait ? { wait: true } : {}), signal: ctx.signal });
    return { ...next, writes: { [c.output]: out } };
  },
};
