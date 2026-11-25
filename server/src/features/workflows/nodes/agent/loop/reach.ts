import type { AgentTool } from '../../../../../../../contracts/workflow-agent.ts';
import type { NodeReachFacts } from '../../module.ts';
import { preset } from '../../../presets.ts';
import { hostsIn, secretsIn } from '../../../permissions/scan.ts';
import { parseActionId } from '../../../actions/id.ts';
import { parsePattern, requestKey, signedKey } from '../../../agent/tools/request-url.ts';

export type ConcreteTool = Exclude<AgentTool, { kind: 'kit' }>;

export function toolReach(t: AgentTool): NodeReachFacts {
  if (t.kind === 'mcp') return { connections: [{ connectionId: t.connectionId, scopes: [`tool:${t.tool}`] }], tools: [`mcp:${t.connectionId}/${t.tool}`] };
  if (t.kind === 'http') return { hosts: hostsIn(preset(t.presetId)?.config ?? { url: '' }), secrets: secretsIn(preset(t.presetId)?.config), tools: [`http:${t.presetId}`] };
  if (t.kind === 'workflow') return { workflows: [t.workflowId], tools: [`workflow:${t.workflowId}`] };
  if (t.kind === 'code') return { code: true, hosts: t.code.egressHosts ?? [], paths: t.code.readPaths ?? [], secrets: t.code.secrets ?? [], tools: [`code:${t.codeId}`] };
  if (t.kind === 'action') return actionReach(t.actionId);
  if (t.kind === 'request') {
    const p = parsePattern(t.urlPattern, ['https', 'http']);
    if (typeof p === 'string') return { tools: [`request:${t.id}`] };
    const key = signedKey(requestKey(t.method, p), t.connectionId);
    return { hosts: [p.host], secrets: t.secret ? [t.secret.name] : [], tools: [key], ...(t.connectionId ? { connections: [{ connectionId: t.connectionId, scopes: [key] }] } : {}) };
  }
  return { tools: [`kit:${t.kitId}`] };
}

// The same reach as the older kinds, keyed on the action id; a malformed id reaches nothing and is refused when the step opens it.
function actionReach(actionId: string): NodeReachFacts {
  const a = parseActionId(actionId);
  if (!a) return { tools: [actionId] };
  if (a.kind === 'service') return { connections: [{ connectionId: a.connectionId, scopes: [`service:/${a.action}`] }], tools: [actionId] };
  if (a.kind === 'mcp') return { connections: [{ connectionId: a.connectionId, scopes: [`tool:${a.tool}`] }], tools: [actionId] };
  if (a.kind === 'workflow') return { workflows: [a.workflowId], tools: [actionId] };
  return { hosts: hostsIn(preset(a.presetId)?.config ?? { url: '' }), secrets: secretsIn(preset(a.presetId)?.config), tools: [actionId] };
}

export function loopReach(config: unknown): NodeReachFacts {
  const c = config as { tools?: AgentTool[]; limits?: { maxUsd?: number } };
  const facts = (c.tools ?? []).map(toolReach);
  const merge = (k: 'hosts' | 'secrets' | 'paths' | 'tools' | 'workflows') => facts.flatMap((f) => f[k] ?? []);
  return {
    connections: facts.flatMap((f) => f.connections ?? []), hosts: merge('hosts'), secrets: merge('secrets'), paths: merge('paths'), tools: merge('tools'), workflows: merge('workflows'),
    code: facts.some((f) => f.code), spendCapUsd: c.limits?.maxUsd ?? null,
  };
}
