import { z } from 'zod';
import { defineSpec, stateKey } from '../../shared.ts';
import { Value } from '../values.ts';

export const spec = defineSpec({
  type: 'tool.mcp', category: 'tool',
  config: z.strictObject({
    connection: z.string().min(1).max(64), tool: z.string().min(1).max(128),
    arguments: z.record(z.string().min(1).max(128), Value).optional(), output: stateKey,
  }),
  ports: () => ({ in: ['in'], out: ['next', 'rejected'] }), writes: (c) => [c.output],
  help: { summary: 'Calls one tool of one of your MCP connections. A tool you have not allowed asks you first; the arguments can read run state.', example: 'Create a GitHub issue titled state.title with the connection "github".' },
});
