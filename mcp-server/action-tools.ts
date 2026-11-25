import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { ActionDescriptorDto } from '../contracts/workflows.ts';

type Bridge = <T>(tool: string, body: unknown) => Promise<T>;
type Answer = (work: () => Promise<string>) => Promise<CallToolResult>;

const nameOf = (id: string) => `action_${id.replace(/[^A-Za-z0-9_-]+/g, '_')}`.slice(0, 64);

// The actions the person chose to offer, one tool each; nothing when none is offered, the switch is off or ERZA cannot be asked.
export async function registerActionTools(server: McpServer, bridge: Bridge, answer: Answer): Promise<void> {
  const listed = await bridge<{ actions: ActionDescriptorDto[] }>('actions/list', {}).catch(() => ({ actions: [] }));
  const seen = new Set<string>();
  for (const a of listed.actions) {
    const name = nameOf(a.id);
    if (seen.has(name)) continue;
    seen.add(name);
    server.registerTool(name, {
      title: a.title,
      description: `${a.summary} Give the inputs as "input", matching this JSON Schema: ${JSON.stringify(a.inputSchema).slice(0, 2_000)}`,
      inputSchema: { input: z.record(z.string(), z.unknown()).optional().describe('The inputs of the action.') },
      annotations: { readOnlyHint: false, openWorldHint: true },
    }, ({ input }) => answer(async () => (await bridge<{ text: string }>('actions/call', { id: a.id, args: input ?? {} })).text));
  }
}
