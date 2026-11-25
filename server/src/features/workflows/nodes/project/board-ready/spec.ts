import { z } from 'zod';
import { UNDECLARED_WRITES } from '../../../../../shared/config/workflow-project.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const readyRules = { undeclared: z.enum(UNDECLARED_WRITES).optional(), dependsOn: z.enum(['done', 'integrated']).optional(), max: z.int().min(1).optional() };

export const spec = defineSpec({
  type: 'board.ready', category: 'project',
  config: z.strictObject({ ...readyRules, output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Picks the next wave of cards that may start together, by the board\'s own Start rules: no closed task, no open blocker, no shared files, the review and spend limits, and free sessions and copies. A card that names no files goes alone unless undeclared is parallel. With dependsOn integrated, a blocker counts as met once its item is merged into the branch of this run, so a waiting card joins a later wave.', example: 'state.wave = the cards to build side by side now.' },
});
