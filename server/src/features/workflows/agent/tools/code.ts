import type { AgentTool } from '../../../../../../contracts/workflow-agent.ts';
import type { AgentStepRequest, CodeStepRequest } from '../../engine/port.ts';
import { asResult, type AgentToolHandle, type ToolDeps } from './handle.ts';

type Code = Extract<AgentTool, { kind: 'code' }>;

// A saved snippet as a tool: it runs in the code sandbox with only the grants it names, and reads the model's arguments as inputs.input.
export function codeTool(t: Code, req: AgentStepRequest, d: ToolDeps): AgentToolHandle {
  if (!d.code) throw new Error('Code tools are not available: no sandbox is configured.');
  const run = d.code;
  const c = t.code;
  return {
    key: `code_${t.id}`, grantKey: `code:${t.codeId}`, source: 'Code', name: t.codeId, approval: t.approval, gate: { kind: 'code' },
    description: c.description ?? `Runs the saved ${c.language} snippet "${t.codeId}".`,
    inputSchema: c.inputSchema ?? { type: 'object', properties: {} },
    risky: () => true,
    call: async (args, signal) => {
      const spec: CodeStepRequest['spec'] = { language: c.language, code: c.code, minLevel: c.minLevel as CodeStepRequest['spec']['minLevel'], outputSchema: true, grants: { egressHosts: c.egressHosts ?? [], readPaths: c.readPaths ?? [], secrets: c.secrets ?? [] }, limits: {} };
      const out = await run({ runId: req.runId, nodeId: req.nodeId, attempt: req.attempt, scope: req.scope, runAs: req.runAs, projectId: req.projectId, emit: () => {}, signal, spec, inputs: { input: args ?? {} } });
      if (out.exitReason !== 'ok') throw new Error(`The code ended with ${out.exitReason}${out.logs ? `: ${out.logs.slice(-500)}` : ''}`);
      return asResult(out.outputs, d.outputChars);
    },
  };
}
