import { z } from 'zod';
import { defineSpec, trigger } from '../../shared.ts';

export const spec = defineSpec({
  type: 'trigger.file', category: 'trigger',
  config: z.strictObject({ projectId: z.string().min(1).max(100), folder: z.string().max(500).optional(), extensions: z.array(z.string().regex(/^\.?[\w-]{1,16}$/)).max(20).optional(), on: z.enum(['created', 'changed', 'any']).optional(), batch: z.boolean().optional() }),
  ports: () => trigger, writes: () => [],
  help: { summary: 'Starts this workflow when a file is created or changed under a folder of a registered project. Ignored paths (git-ignored files, node_modules and the like) never start it, and a burst of changes to one file starts it once. The input is projectId, path and kind. With batch on, one run takes a whole burst after a quiet time, with the input projectId, paths and kinds; changes made while its own run is going never start it again.', example: 'Review a document whenever one changes under docs/.' },
});
