import { z } from 'zod';
import { defineSpec, portName } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.router', category: 'flow',
  config: z.strictObject({ cases: z.array(portName).min(1).max(20).refine((c) => new Set(c).size === c.length, 'each case once') }),
  ports: (c) => ({ in: ['in'], out: [...c.cases, 'default'] }), writes: () => [],
  help: { summary: 'Sends the run down the first case whose condition holds, or down default.', example: 'Case "good" when state.review.score >= 8; otherwise default.' },
});
