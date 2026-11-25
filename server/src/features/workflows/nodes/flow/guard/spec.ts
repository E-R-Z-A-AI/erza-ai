import { z } from 'zod';
import { checkComplete, checkShape } from '../../../../../../../contracts/workflow-agent.ts';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.guard', category: 'human',
  config: z.strictObject({ value: ExpressionSchema, ...checkShape, action: z.enum(['check', 'sanitize']), output: stateKey.optional(), reason: stateKey.optional() }).superRefine(checkComplete),
  ports: () => ({ in: ['in'], out: ['pass', 'fail'] }), writes: (c) => [...(c.output ? [c.output] : []), ...(c.reason ? [c.reason] : [])],
  help: { summary: 'Checks a value in state with rules (personal data, secrets, words, patterns, topics, links, JSON shape), a cheap model, or both. Pass goes on with the text, masked if you chose sanitize; fail carries the reason.', example: 'Check state.reply for email addresses; on fail, route to a person.' },
});
