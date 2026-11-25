import { isProviderFailure, statusMatcher, withFallback } from '../../../agent/fallback.ts';
import { cfg, next, withContext, withoutKeyEcho, type StepExecutor } from '../../../engine/steps.ts';
import { fileRefOf, filesOf } from '../../file/shared.ts';
import { answerStructured } from './answer.ts';

interface Config { profileId: string; attachments?: { lang: string; src: string }[]; fallbackProfileIds?: string[]; prompt: string; output: string; format?: { kind: 'text' } | { kind: 'structured'; schema: Record<string, unknown> } }

export const step: StepExecutor = {
  idempotent: true, step: 'model',
  run: async (ctx) => {
    const c = cfg<Config>(ctx.node);
    const files = c.attachments?.length ? c.attachments.map((x) => fileRefOf(ctx.evaluate(x), 'An attachment')) : [];
    const policy = ctx.bindings.modelPolicy;
    const schema = c.format?.kind === 'structured' ? c.format.schema : null;
    if (schema && !policy) throw new Error('A structured answer needs the model settings of this engine, which it does not have.');
    const prompt = withContext(c.prompt, ctx);
    const statuses = statusMatcher(policy?.fallbackStatus ?? '');
    const { result } = await withFallback({
      profileIds: [c.profileId, ...(policy ? c.fallbackProfileIds ?? [] : [])], max: policy?.fallbackMax ?? 1, req: ctx.request, gate: ctx.bindings.gate, reasonChars: policy?.reasonChars ?? 0,
      isProviderFailure: (e) => isProviderFailure(e, ctx.request.signal, statuses),
      run: async (profileId) => {
        const parts = files.length ? (await filesOf(ctx).attach({ scope: ctx.run.scope, runId: ctx.run.id, nodeId: ctx.node.id, files, profileId, signal: ctx.signal })).parts : [];
        const ask = (text: string) => ctx.bindings.model({ ...ctx.request, profileId, prompt: text, ...(parts.length ? { parts } : {}), ...(schema ? { json: true as const } : {}) });
        if (!schema) { const out = await ask(prompt); return { value: withoutKeyEcho(out.text, ctx) as unknown, costUsd: out.costUsd, tokens: out.tokens }; }
        const got = await answerStructured({ schema, prompt, repairPrompt: policy!.repairPrompt, ask });
        return { value: got.value, costUsd: got.costUsd, tokens: undefined };
      },
    });
    return { ...next, writes: { [c.output]: result.value }, costUsd: result.costUsd, ...(result.tokens ? { tokens: result.tokens } : {}) };
  },
};
