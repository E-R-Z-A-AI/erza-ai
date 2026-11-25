import { z } from 'zod';
import { ExpressionSchema } from '../../../../../../../contracts/workflows.ts';
import { defineSpec, stateKey, through } from '../../shared.ts';
import { projectPath } from '../shared.ts';

export const spec = defineSpec({
  type: 'project.files', category: 'project',
  config: z.strictObject({ folder: projectPath, pattern: z.string().max(200).optional(), exclude: z.array(z.string().min(1).max(200)).max(50).optional(), changedSince: ExpressionSchema.optional(), output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Lists the files of a folder in the run\'s project with their size, time and hash; never their contents.', example: 'state.specs = every .md file under .agents/specs, leaving out README.md and the index.' },
});
