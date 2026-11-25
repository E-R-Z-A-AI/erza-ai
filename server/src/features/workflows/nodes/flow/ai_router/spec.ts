import { z } from 'zod';
import { defineSpec, portName, stateKey } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.ai_router', category: 'flow',
  config: z.strictObject({
    profileId: z.string().min(1),
    instruction: z.string().max(2_000).optional(),
    cases: z.array(z.strictObject({ name: portName, description: z.string().min(1).max(300) })).min(1).max(20).refine((c) => new Set(c.map((x) => x.name)).size === c.length, 'each case once'),
    reason: stateKey.optional(),
  }),
  ports: (c) => ({ in: ['in'], out: [...c.cases.map((x) => x.name), 'default'] }), writes: (c) => (c.reason ? [c.reason] : []),
  help: { summary: 'A model reads the state and inputs and picks one case from the description you gave each; any other answer takes default. The choice and its reason are kept in the run log, and a replay never asks again.', example: 'Case "refund" when the message asks for money back; case "question" when it asks how something works.' },
});
