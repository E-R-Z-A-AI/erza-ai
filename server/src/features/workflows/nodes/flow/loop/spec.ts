import { z } from 'zod';
import { defineSpec } from '../../shared.ts';

export const spec = defineSpec({
  type: 'flow.loop', category: 'flow', config: z.strictObject({ max: z.int().min(1).max(100) }), loop: true,
  ports: () => ({ in: ['in', 'again'], out: ['body', 'done'] }), writes: () => [],
  help: { summary: 'Repeats its body at most max times, then goes on through done.', example: 'Revise the draft up to 3 times.' },
});
