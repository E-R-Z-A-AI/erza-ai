import type { AgentTool } from '../../../../../../contracts/workflow-agent.ts';
import type { ToolDeps } from './handle.ts';

// A kit reference becomes the tools the kit holds now; a tool's own approval wins over the one on the reference.
export async function expandKits(tools: AgentTool[], kits: ToolDeps['kits']): Promise<Exclude<AgentTool, { kind: 'kit' }>[]> {
  const out: Exclude<AgentTool, { kind: 'kit' }>[] = [];
  for (const t of tools) {
    if (t.kind !== 'kit') { out.push(t); continue; }
    const kit = await kits?.get(t.kitId);
    if (!kit) throw new Error(`The tool kit ${t.kitId} does not exist.`);
    for (const inner of kit.tools) {
      if (inner.kind === 'kit') continue;
      out.push({ ...inner, id: `${t.id}_${inner.id}`.slice(0, 32), approval: inner.approval === 'inherit' ? t.approval : inner.approval });
    }
  }
  return out;
}
