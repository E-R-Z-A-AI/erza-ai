import { z } from 'zod';
import { defineSpec, stateKey, through } from '../../shared.ts';

export const spec = defineSpec({
  type: 'code.run', category: 'data',
  config: z.strictObject({
    language: z.enum(['javascript', 'python']), code: z.string().min(1).max(100_000), minLevel: z.int().min(1).max(3), output: stateKey,
    egressHosts: z.array(z.string().min(1).max(253)).max(50).optional(), readPaths: z.array(z.string().min(1).max(1_000)).max(20).optional(), secrets: z.array(z.string().min(1).max(64)).max(20).optional(),
    limits: z.strictObject({ wallMs: z.int().min(100), memoryMb: z.int().min(16), outputBytes: z.int().min(100), processes: z.int().min(1) }).partial().optional(),
    outputSchema: z.record(z.string(), z.unknown()).optional(),
  }),
  ports: () => through, writes: (c) => [c.output],
  help: { summary: 'Runs your code in an isolated sandbox with no network, files or secrets unless you grant them. The code reads the run inputs as inputs.input and the state as inputs.state, and what it returns is kept in a state key. Granted read paths are listed in process.env.ERZA_READ_PATHS (a JSON array, in the order granted). This step may read folders inside this project or ones you added. Never: your home folder, sign-in and key folders, browser profiles, ERZA\'s own folder. Use await import() for modules, not require. A git worktree cannot be used with git inside the sandbox.', example: 'return inputs.state.orders.reduce((sum, o) => sum + o.total, 0);' },
});
