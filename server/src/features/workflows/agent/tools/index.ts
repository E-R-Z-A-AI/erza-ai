import type { AgentStepRequest } from '../../engine/port.ts';
import { actionTool, asMcpTool } from './action.ts';
import { codeTool } from './code.ts';
import { requestTool } from './request.ts';
import type { AgentToolHandle, OpenedTools, ToolDeps } from './handle.ts';
import { httpTool } from './http.ts';
import { expandKits } from './kit.ts';
import { knowledgeTools } from './knowledge.ts';
import { mcpTools } from './mcp.ts';
import { unsureTool } from './unsure.ts';
import { workflowTool } from './workflow.ts';

export type { AgentToolHandle, OpenedTools, ToolDeps } from './handle.ts';

// Every tool of the step, whatever its kind, as one list the loop offers the model; the loop gates each call the same way.
export async function openAgentTools(req: AgentStepRequest, d: ToolDeps): Promise<OpenedTools> {
  const tools = await expandKits(req.tools, d.kits);
  const mcp = tools.flatMap((t) => (t.kind === 'mcp' ? [t] : t.kind === 'action' ? (asMcpTool(t) ? [asMcpTool(t)!] : []) : []));
  const opened = mcp.length ? await mcpTools(mcp, req, d) : { handles: [] as AgentToolHandle[], close: async () => {} };
  try {
    const handles: AgentToolHandle[] = [...opened.handles];
    for (const t of tools) {
      if (t.kind === 'http') handles.push(httpTool(t, req, d));
      else if (t.kind === 'workflow') handles.push(await workflowTool(t, req, d));
      else if (t.kind === 'code') handles.push(codeTool(t, req, d));
      else if (t.kind === 'action' && !asMcpTool(t)) handles.push(await actionTool(t, req, d));
      else if (t.kind === 'request') handles.push(requestTool(t, req, d));
    }
    handles.push(...knowledgeTools(req.settings ?? {}, req, d));
    if (req.settings?.unsure) handles.push(unsureTool(d));
    const seen = new Set<string>();
    for (const h of handles) { if (seen.has(h.key)) throw new Error(`Two tools share the name "${h.key}"; give them different ids.`); seen.add(h.key); }
    return { handles, close: opened.close };
  } catch (e) { await opened.close(); throw e; }
}
