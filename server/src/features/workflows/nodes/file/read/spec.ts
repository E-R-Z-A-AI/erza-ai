import { z } from 'zod';
import { defineSpec, stateKey, through, words } from '../../shared.ts';

export const spec = defineSpec({
  type: 'file.read', category: 'data',
  config: z.strictObject({ projectId: z.string().min(1).max(100).optional(), folder: z.string().min(1).max(500), name: words, output: stateKey }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Takes a copy of a file from a project folder into the run, as a file the next steps can read.', example: 'state.brief = docs/brief.docx from the project.' },
});
