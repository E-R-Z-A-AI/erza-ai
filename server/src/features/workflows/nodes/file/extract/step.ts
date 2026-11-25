import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { fileRefOf, filesOf } from '../shared.ts';

export const step: StepExecutor = {
  idempotent: true, step: 'file',
  run: async (ctx) => {
    const c = cfg<{ file: { lang: string; src: string }; format?: 'text' | 'markdown' | 'json'; sheet?: string; ocr?: boolean; output: string }>(ctx.node);
    const files = filesOf(ctx);
    const out = await files.extract({ scope: ctx.run.scope, file: fileRefOf(ctx.evaluate(c.file)), format: c.format ?? 'markdown', ...(c.sheet ? { sheet: c.sheet } : {}), ...(c.ocr ? { ocr: true } : {}), signal: ctx.signal });
    return { ...next, writes: { [c.output]: out } };
  },
};
