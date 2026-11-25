import type { AgentTool } from '../../../../../../contracts/workflow-agent.ts';
import { fenceUntrusted } from '../../../../shared/untrusted.ts';
import { parseActionId } from '../../actions/id.ts';
import type { AgentStepRequest } from '../../engine/port.ts';
import { asResult, type AgentToolHandle, type ToolDeps } from './handle.ts';
import { httpTool } from './http.ts';
import { workflowTool } from './workflow.ts';

type Action = Extract<AgentTool, { kind: 'action' }>;
type Mcp = Extract<AgentTool, { kind: 'mcp' }>;

// An MCP action is the MCP tool it names, opened with the others in one session.
export function asMcpTool(t: Action): Mcp | null {
  const a = parseActionId(t.actionId);
  return a?.kind === 'mcp' ? { id: t.id, approval: t.approval, kind: 'mcp', connectionId: a.connectionId, tool: a.tool } : null;
}

// Results from a service or a web address are text from outside: they reach the model fenced.
const fenced = (h: AgentToolHandle, actionId: string, d: ToolDeps): AgentToolHandle => ({
  ...h, call: async (args, signal) => fenceUntrusted(String(await h.call(args, signal)), actionId, d.labelChars ?? 0),
});

// One catalogue entry as a tool: the same gate, approval and grant path as the older kinds, keyed on the action id.
export async function actionTool(t: Action, req: AgentStepRequest, d: ToolDeps): Promise<AgentToolHandle> {
  const a = parseActionId(t.actionId);
  if (!a || a.kind === 'mcp') throw new Error(`"${t.actionId}" is not an action this step can open.`);
  const key = `action_${t.id}`;
  if (a.kind === 'workflow') return { ...(await workflowTool({ id: t.id, approval: t.approval, kind: 'workflow', workflowId: a.workflowId }, req, d)), key, grantKey: t.actionId };
  if (a.kind === 'preset') return fenced({ ...httpTool({ id: t.id, approval: t.approval, kind: 'http', presetId: a.presetId }, req, d), key, grantKey: t.actionId }, t.actionId, d);
  if (!d.service || !d.serviceAction) throw new Error('Service actions are not available here.');
  const info = d.serviceAction(a.connectionId, a.action);
  if (!info) throw new Error(`The action ${t.actionId} is not available: its account is not connected, or the service has no such action.`);
  if (info.unavailable) throw new Error(info.unavailable);
  const service = d.service;
  return fenced({
    key, grantKey: t.actionId, source: info.serviceName, name: info.title, approval: t.approval, gate: { kind: 'service' },
    description: `${info.title}. ${info.summary}`, inputSchema: info.input,
    risky: () => info.risky !== null,
    call: async (args, signal) => {
      const input = Object.fromEntries(Object.entries((args ?? {}) as Record<string, unknown>).map(([k, v]) => [k, { value: v }]));
      // Only reached after authorize() approved this call, so the binding is told so; it still applies placement, policy and egress.
      const out = await service({ runId: req.runId, nodeId: req.nodeId, attempt: req.attempt, scope: req.scope, runAs: req.runAs, projectId: req.projectId, emit: () => {}, signal, workflowId: req.workflowId, connectionId: a.connectionId, service: info.serviceId, action: a.action, input, approved: true });
      if (out.kind !== 'done') throw new Error('The service asked for an approval the step had already given.');
      return asResult(out.result, d.outputChars);
    },
  }, t.actionId, d);
}
