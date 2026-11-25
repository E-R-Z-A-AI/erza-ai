import { cfg, type StepExecutor } from '../../../engine/steps.ts';

export const step: StepExecutor = {
  idempotent: true,
  run: (ctx) => {
    const cases = cfg<{ cases: string[] }>(ctx.node).cases;
    for (const port of cases) {
      const held = ctx.graph.edges(ctx.node.id, port).filter((e) => e.when && ctx.evaluate(e.when) === true);
      if (held.length) return { port, edges: held };
    }
    return { port: 'default' };
  },
};
