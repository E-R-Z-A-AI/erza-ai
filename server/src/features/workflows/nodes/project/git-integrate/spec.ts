import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'git.integrate', category: 'project',
  config: z.strictObject({ branch: z.union([z.string().min(1).max(200), ExpressionSchema]), mode: z.enum(['check', 'merge', 'undo']).optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Checks whether an item\'s branch merges cleanly into this run\'s own branch (check, the default), merges it there (merge), or backs its last merge out with a revert commit (undo). Name the item by its run id or its branch. Your own branch and checkout are never touched; only your Merge changes them.', example: 'For each finished item, merge its branch into the run\'s branch.' },
});
