import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

const MAX_SETS = 20;
const entry = z.strictObject({ key: stateKey, value: ExpressionSchema });
const legacy = entry;

export const spec = defineSpec({
  type: 'data.set', category: 'data',
  config: z.strictObject({ sets: z.array(entry).min(1).max(MAX_SETS) }).refine((c) => new Set(c.sets.map((e) => e.key)).size === c.sets.length, { message: 'sets the key two times', path: ['sets'] }),
  migrate: (raw) => (legacy.safeParse(raw).success ? { sets: [raw] } : raw),
  ports: () => through, writes: (c) => c.sets.map((e) => e.key),
  help: { summary: 'Keeps the values of expressions in state keys, all read from the state as it was before the step.', example: 'state.label = state.title + " (reviewed)", state.count = size(state.items).' },
});
