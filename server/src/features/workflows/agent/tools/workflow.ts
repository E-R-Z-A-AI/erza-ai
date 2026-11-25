import type { AgentTool } from '../../../../../../contracts/workflow-agent.ts';
import type { AgentStepRequest } from '../../engine/port.ts';
import { asResult, type AgentToolHandle, type ToolDeps } from './handle.ts';

type Flow = Extract<AgentTool, { kind: 'workflow' }>;

// A published workflow of the same scope as a tool: its inputs are the tool's arguments, and its final state is the result.
export async function workflowTool(t: Flow, req: AgentStepRequest, d: ToolDeps): Promise<AgentToolHandle> {
  if (!d.workflows) throw new Error('Workflow tools are not available here.');
  const workflows = d.workflows;
  const found = await workflows.describe(t.workflowId, req.scope);
  if (!found) throw new Error(`The workflow ${t.workflowId} is not available as a tool: it must exist, be published and be in this scope.`);
  const properties = (found.inputs as { properties?: unknown }).properties;
  return {
    key: `workflow_${t.id}`, grantKey: `workflow:${t.workflowId}`, source: 'Workflow', name: found.name, approval: t.approval, gate: { kind: 'workflow' },
    description: `Runs the workflow "${found.name}" and returns what it produced.`,
    inputSchema: properties && typeof properties === 'object' ? { ...found.inputs, type: 'object' } : { type: 'object', properties: {} },
    risky: () => true,
    call: async (args, signal) => asResult(await workflows.runChild({ workflowId: t.workflowId, input: (args ?? {}) as Record<string, unknown>, req, signal }), d.outputChars),
  };
}
