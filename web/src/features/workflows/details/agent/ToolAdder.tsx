import type { AgentLoopConfigV2, KitSummary } from '../../../../../../contracts/workflow-agent.ts';
import type { ActionsResponse, WorkflowToolsResponse, WorkflowsResponse } from '../../../../../../contracts/workflows.ts';
import { useResource } from '../../../../shared/useResource.ts';
import { SELECT } from '../issues.tsx';
import { hasTool, type ToolDraft } from './agentModel.ts';

export const needsConnection = (preset: { connectionHint?: string }, tools: WorkflowToolsResponse | null, chosen?: string): boolean =>
  !!preset.connectionHint && !chosen && !tools?.connections.some((c) => `${c.id} ${c.name}`.toLowerCase().includes(preset.connectionHint!.toLowerCase()));

const REQUEST: ToolDraft = { kind: 'request', method: 'GET', urlPattern: 'https://api.example.com/*' };
const CODE: ToolDraft = { kind: 'code', codeId: 'snippet', code: { language: 'javascript', code: 'return inputs;', minLevel: 1 } };

// One list of everything an agent can be given; choosing an entry adds it with the approval left to inherit.
export function ToolAdder({ config, tools, workflowId, onAdd, readOnly }: { config: AgentLoopConfigV2; tools: WorkflowToolsResponse | null; workflowId: string; onAdd: (t: ToolDraft) => void; readOnly: boolean }) {
  const workflows = useResource<WorkflowsResponse>('/api/workflows').data?.workflows.filter((w) => w.publishedVersionId && w.id !== workflowId) ?? [];
  const kits = useResource<{ kits: KitSummary[] }>('/api/agent-kits').data?.kits ?? [];
  const actions = useResource<ActionsResponse>('/api/actions').data?.actions.filter((a) => a.id.startsWith('service:')) ?? [];
  const pick = (code: string) => {
    const [kind, a, b] = code.split('|');
    const draft: ToolDraft | null = kind === 'mcp' ? { kind, connectionId: a, tool: b } : kind === 'http' ? { kind, presetId: a } : kind === 'workflow' ? { kind, workflowId: a } : kind === 'kit' ? { kind, kitId: a } : kind === 'action' ? { kind, actionId: a } : kind === 'code' ? CODE : kind === 'request' ? REQUEST : null;
    if (draft && (draft.kind === 'code' || draft.kind === 'request' || !hasTool(config, draft))) onAdd(draft);
  };
  const http = (tools?.presets ?? []).filter((p) => p.type === 'http.request');
  return (
    <select aria-label="Add a tool" className={SELECT} disabled={readOnly || !tools} value="" onChange={(e) => e.target.value && pick(e.target.value)}>
      <option value="">{tools ? 'Add a tool…' : 'Loading tools…'}</option>
      {(tools?.connections ?? []).filter((c) => c.tools.length).map((c) => (
        <optgroup key={c.id} label={`MCP: ${c.name}`}>{c.tools.map((t) => <option key={t.name} value={`mcp|${c.id}|${t.name}`} disabled={hasTool(config, { kind: 'mcp', connectionId: c.id, tool: t.name })}>{t.name}</option>)}</optgroup>
      ))}
      {http.length > 0 && <optgroup label="Web services">{http.map((p) => <option key={p.id} value={`http|${p.id}`} disabled={hasTool(config, { kind: 'http', presetId: p.id })}>{p.title}{needsConnection(p, tools) ? ' (needs connection)' : ''}</option>)}</optgroup>}
      {workflows.length > 0 && <optgroup label="Published workflows">{workflows.map((w) => <option key={w.id} value={`workflow|${w.id}`} disabled={hasTool(config, { kind: 'workflow', workflowId: w.id })}>{w.name}</option>)}</optgroup>}
      {kits.length > 0 && <optgroup label="Tool kits">{kits.map((k) => <option key={k.id} value={`kit|${k.id}`} disabled={hasTool(config, { kind: 'kit', kitId: k.id })}>{k.name} ({k.tools.length})</option>)}</optgroup>}
      {actions.length > 0 && <optgroup label="Connected app actions">{actions.map((a) => <option key={a.id} value={`action|${a.id}`} disabled={!!a.unavailable || hasTool(config, { kind: 'action', actionId: a.id })}>{a.title}{a.risk ? ' (asks first)' : ''}{a.unavailable ? ' (unavailable)' : ''}</option>)}</optgroup>}
      <optgroup label="Your own"><option value="code|">A code snippet</option><option value="request|">A web request</option></optgroup>
    </select>
  );
}
