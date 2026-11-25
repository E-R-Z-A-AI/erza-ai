import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.wait', category: 'flow',
  config: z.strictObject({ duration: z.strictObject({ amount: z.int().min(1), unit: z.enum(['seconds', 'minutes', 'hours', 'days']) }).optional(), until: ExpressionSchema.optional() })
    .refine((c) => (c.duration === undefined) !== (c.until === undefined), 'Set exactly one of duration and until.'),
  ports: () => through, writes: () => [],
  help: { summary: 'Parks the run for a while or until a time. Nothing runs meanwhile, and it carries on after a restart.', example: 'Wait 2 hours, or until state.sendAt.' },
});
