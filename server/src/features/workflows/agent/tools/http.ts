import type { AgentTool } from '../../../../../../contracts/workflow-agent.ts';
import type { AgentStepRequest, Field } from '../../engine/port.ts';
import { preset } from '../../presets.ts';
import { asResult, type AgentToolHandle, type ToolDeps } from './handle.ts';

type Http = Extract<AgentTool, { kind: 'http' }>;
const isExpression = (v: unknown) => !!v && typeof v === 'object' && 'src' in v;
const READ = ['GET', 'HEAD'];

// A service preset becomes a tool: its method, address and headers are fixed by the preset, and the model supplies only the body.
export function httpTool(t: Http, req: AgentStepRequest, d: ToolDeps): AgentToolHandle {
  const p = preset(t.presetId);
  if (!p || p.type !== 'http.request') throw new Error(`There is no HTTP service preset "${t.presetId}".`);
  if (!d.http) throw new Error('HTTP tools are not available here.');
  const c = p.config as { method: string; url: string; headers?: Record<string, unknown>; body?: unknown };
  if (typeof c.url !== 'string' || Object.values(c.headers ?? {}).some((v) => typeof v !== 'string')) throw new Error(`The preset "${t.presetId}" cannot be used as an agent tool.`);
  const http = d.http;
  const takesBody = !READ.includes(c.method) && (c.body === undefined || isExpression(c.body));
  return {
    key: `http_${t.id}`, grantKey: `http:${t.presetId}`, source: p.service, name: p.title, approval: t.approval, gate: { kind: 'http' },
    description: `${p.title}. ${p.summary}`,
    inputSchema: { type: 'object', properties: takesBody ? { body: { description: 'The request body, as JSON or text.' } } : {}, additionalProperties: false },
    risky: () => !READ.includes(c.method),
    call: async (args, signal) => {
      const headers = Object.fromEntries(Object.entries(c.headers ?? {}).map(([k, v]): [string, Field] => [k, { literal: v as string }]));
      const given = (args as { body?: unknown } | null)?.body;
      const body: Field | undefined = takesBody ? (given === undefined ? undefined : { value: given }) : typeof c.body === 'string' ? { literal: c.body } : undefined;
      const out = await http({ runId: req.runId, nodeId: req.nodeId, attempt: req.attempt, scope: req.scope, runAs: req.runAs, projectId: req.projectId, emit: () => {}, signal, method: c.method, url: { literal: c.url }, headers, ...(body ? { body } : {}) });
      return asResult({ status: out.status, ok: out.ok, body: out.body }, d.outputChars);
    },
  };
}
