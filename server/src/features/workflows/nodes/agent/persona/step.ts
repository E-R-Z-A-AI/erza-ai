import type { DispatchRequest } from '../../../engine/port.ts';
import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { exitPrompt, parseExit, type ExitCase } from './exit.ts';
import { handoffOf } from './handoff.ts';

export const step: StepExecutor = {
  idempotent: false, step: 'runtime',
  run: async (ctx) => {
    const c = cfg<{ personaId: string; prompt: string; output: string; receives?: string[]; continueFrom?: string; cases?: ExitCase[]; asks?: string[] } & Partial<DispatchRequest>>(ctx.node);
    const handoff = await handoffOf(ctx, c.receives);
    const prompt = c.cases ? `${c.prompt}\n\n${exitPrompt(c.cases)}` : c.prompt;
    const out = await ctx.bindings.runtime({ ...ctx.request, personaId: c.personaId, prompt, input: ctx.run.input, handoff, ...(c.asks?.length ? { asks: c.asks } : {}), ...(c.continueFrom ? { continueFrom: c.continueFrom } : {}), ...(c.members ? { dispatch: { members: c.members, maxParallel: c.maxParallel, maxTasks: c.maxTasks, isolate: c.isolate } } : {}), onHandle: ctx.onHandle });
    if (!c.cases) return { ...next, writes: { [c.output]: out.text }, costUsd: out.costUsd, ...(out.tokens ? { tokens: out.tokens } : {}) };
    const { exit, text } = parseExit(out.text, c.cases.map((x) => x.name));
    ctx.request.emit({ kind: 'route', nodeId: ctx.node.id, visit: ctx.vars.visits, case: exit, reason: exit === 'default' ? 'The persona named no exit of this step, so the default was taken.' : '', costUsd: out.costUsd });
    return { port: exit, writes: { [c.output]: text }, costUsd: out.costUsd, ...(out.tokens ? { tokens: out.tokens } : {}) };
  },
};
