import type { ActionDescriptor } from '../port.ts';

export interface McpFacts { connections: () => Promise<{ id: string; name: string; health: { state: string; tools: { name: string; description: string }[] } }[]> }

// The person's per-tool rule decides the risk when the loop opens the tool, so the catalogue states none.
export async function mcpActions(f: McpFacts): Promise<ActionDescriptor[]> {
  return (await f.connections()).flatMap((c) => c.health.tools.map((t): ActionDescriptor => ({
    id: `mcp:${c.id}/${t.name}`, title: `${c.name}: ${t.name}`, summary: t.description, inputSchema: { type: 'object' }, needs: ['network'], risk: null,
    ...(c.health.state === 'connected' ? {} : { unavailable: `${c.name} is not connected (${c.health.state}).` }),
  })));
}
