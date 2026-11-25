import type { AgentTool } from '../../../../../../contracts/workflow-agent.ts';
import { NEVER } from '../../engine/mcp-step.ts';
import type { AgentStepRequest } from '../../engine/port.ts';
import type { AgentToolHandle, ToolDeps } from './handle.ts';

type Mcp = Extract<AgentTool, { kind: 'mcp' }>;

export async function mcpTools(tools: Mcp[], req: AgentStepRequest, d: ToolDeps) {
  const session = await d.mcp.openTools(tools.map((t) => ({ connectionId: t.connectionId, tool: t.tool })), req.projectId);
  const handles = session.tools.map((h): AgentToolHandle => {
    const own = tools.find((t) => t.connectionId === h.connectionId && t.tool === h.name)!;
    const verdict = (args: unknown) => d.screen({ projectId: req.projectId, server: h.connection, tool: h.name, arguments: args });
    return {
      key: h.key, description: h.description, inputSchema: h.inputSchema, grantKey: `mcp:${h.connectionId}/${h.name}`, source: h.connection, name: h.name, approval: own.approval,
      ...(h.rule === 'deny' ? { denied: `The person turned ${h.name} off for this connection.` } : {}),
      gate: { kind: 'tool', tool: `${h.connection}/${h.name}` },
      refuse: (args) => { const v = verdict(args); return !v.allow && v.reason.startsWith(NEVER) ? v.reason : null; },
      risky: (args) => h.rule !== 'allow' || !verdict(args).allow,
      call: (args, signal) => h.call(args, signal),
    };
  });
  return { handles, close: () => session.close() };
}
