import { TransformError } from '../../../expression/port.ts';
import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';
import { shaped, sourceOf } from './presets.ts';
import type { TransformConfig } from './spec.ts';

export const step: StepExecutor = {
  idempotent: true,
  run: async (ctx) => {
    const c = cfg<TransformConfig>(ctx.node);
    const transform = ctx.bindings.lang.transform;
    if (!transform) throw new Error('This engine does not run JSONata.');
    if (c.transform.mode === 'limit' && c.transform.count === 0) return { ...next, writes: { [c.output]: [] } };
    const compiled = transform.compile(sourceOf(c.transform));
    if (!compiled.ok) throw new Error(`The transform does not read: ${compiled.error}`);
    const input = ctx.evaluate(c.input);
    const doc = c.transform.mode === 'merge' ? { left: input, right: ctx.evaluate(c.transform.other) } : input;
    const started = Date.now();
    try {
      return { ...next, writes: { [c.output]: shaped(c.transform.mode, await compiled.compiled.evaluate(doc, ctx.signal)) } };
    } catch (e) {
      if (e instanceof TransformError && e.failure !== 'runtime' && e.failure !== 'syntax') ctx.bindings.transformRefused?.({ runId: ctx.run.id, nodeId: ctx.node.id, failure: e.failure, ms: Date.now() - started, inputBytes: JSON.stringify(doc ?? null).length });
      throw e;
    }
  },
};
