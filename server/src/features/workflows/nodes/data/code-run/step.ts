import type { CodeStepSpec, IsolationLevel } from '../../../../executor/index.ts';
import { codeFailure } from '../../../engine/code-failure.ts';
import type { CodeStepRequest } from '../../../engine/port.ts';
import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';

interface CodeConfig {
  language: 'javascript' | 'python'; code: string; minLevel: number; output: string;
  egressHosts?: string[]; readPaths?: string[]; secrets?: string[]; limits?: Partial<CodeStepSpec['limits']>; outputSchema?: Record<string, unknown>;
}

export const step: StepExecutor = {
  idempotent: false, step: 'code',
  run: async (ctx) => {
    if (!ctx.bindings.code) throw new Error('Code steps are not available: no sandbox is configured.');
    const c = cfg<CodeConfig>(ctx.node);
    const held = Object.fromEntries(Object.entries(ctx.vars.values).filter(([, v]) => v !== null));
    const spec: CodeStepRequest['spec'] = {
      language: c.language, code: c.code, minLevel: c.minLevel as IsolationLevel, outputSchema: c.outputSchema ?? true,
      grants: { egressHosts: c.egressHosts ?? [], readPaths: c.readPaths ?? [], secrets: c.secrets ?? [] },
      limits: c.limits ?? {},
    };
    const result = await ctx.bindings.code({ ...ctx.request, spec, inputs: { input: ctx.run.input ?? null, state: held } });
    if (result.exitReason !== 'ok') throw new Error(codeFailure(result.exitReason, result.logs ?? '', c.readPaths));
    return { ...next, writes: { [c.output]: result.outputs } };
  },
};
