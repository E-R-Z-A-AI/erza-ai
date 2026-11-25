import { cfg, next, type StepExecutor } from '../../../engine/steps.ts';

type Entry = { key: string; value: { lang: string; src: string } };

// The engines hand over the stored config unmigrated, so an older { key, value } step is read here too.
export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const c = cfg<{ sets?: Entry[] } & Partial<Entry>>(ctx.node);
    const sets = c.sets ?? [{ key: c.key!, value: c.value! }];
    return { ...next, writes: Object.fromEntries(sets.map((e) => [e.key, ctx.evaluate(e.value)])) };
  },
};
