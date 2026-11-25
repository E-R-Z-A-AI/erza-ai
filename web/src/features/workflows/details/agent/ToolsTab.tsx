import { Package, X } from 'lucide-react';
import { useState } from 'react';
import type { AgentTool, KitSummary } from '../../../../../../contracts/workflow-agent.ts';
import type { ActionsResponse, ValidationIssue, WorkflowsResponse } from '../../../../../../contracts/workflows.ts';
import { api } from '../../../../shared/api.ts';
import { toast, toastError } from '../../../../shared/toast.tsx';
import { Button, Details, INPUT, TEXTAREA } from '../../../../shared/ui.tsx';
import { useResource } from '../../../../shared/useResource.ts';
import { Inline, SELECT } from '../issues.tsx';
import type { FormProps } from '../forms.ts';
import { addTool, APPROVAL_CHOICES, patchTool, removeTool, setApproval, toolWord, type AgentConfig } from './agentModel.ts';
import { needsConnection, ToolAdder } from './ToolAdder.tsx';
import { RequestEditor } from './RequestEditor.tsx';

type CodeTool = Extract<AgentTool, { kind: 'code' }>;

function CodeEditor({ tool, onPatch, readOnly }: { tool: CodeTool; onPatch: (p: Record<string, unknown>) => void; readOnly: boolean }) {
  const put = (code: Partial<CodeTool['code']>) => onPatch({ code: { ...tool.code, ...code } });
  return (
    <Details label="Edit the code">
      <label className="flex flex-col gap-1 text-label font-medium text-faint">Name
        <input className={INPUT} disabled={readOnly} value={tool.codeId} autoComplete="off" onChange={(e) => onPatch({ codeId: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1 text-label font-medium text-faint">What it does
        <input className={INPUT} disabled={readOnly} value={tool.code.description ?? ''} autoComplete="off" onChange={(e) => put({ description: e.target.value || undefined })} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Language
          <select className={SELECT} disabled={readOnly} value={tool.code.language} onChange={(e) => put({ language: e.target.value as 'javascript' | 'python' })}><option value="javascript">JavaScript</option><option value="python">Python</option></select>
        </label>
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Sandbox level
          <input type="number" min={1} max={3} className={INPUT} disabled={readOnly} value={tool.code.minLevel} onChange={(e) => put({ minLevel: Number(e.target.value) })} />
        </label>
      </div>
      <textarea aria-label="Code" rows={6} dir="ltr" spellCheck={false} className={`${TEXTAREA} font-mono text-note`} disabled={readOnly} value={tool.code.code} onChange={(e) => put({ code: e.target.value })} />
    </Details>
  );
}

function SaveKit({ config, onSaved }: { config: AgentConfig; onSaved: () => void }) {
  const [name, setName] = useState<string | null>(null);
  const save = async () => {
    try {
      await api('/api/agent-kits', { method: 'POST', body: { name, tools: config.tools.filter((t) => t.kind !== 'kit') } });
      toast({ title: `Saved the kit "${name}"` });
      setName(null);
      onSaved();
    } catch (e) { toastError('Kit not saved', e); }
  };
  if (name === null) return <Button icon={Package} onClick={() => setName('')}>Save these tools as a kit</Button>;
  return (
    <div className="flex items-center gap-2">
      <input aria-label="Kit name" className={INPUT} autoComplete="off" placeholder="Name of the kit" value={name} onChange={(e) => setName(e.target.value)} />
      <Button tone="primary" disabled={!name.trim()} onClick={() => void save()}>Save</Button>
      <Button tone="quiet" aria-label="Cancel" onClick={() => setName(null)}><X aria-hidden className="size-4" /></Button>
    </div>
  );
}

export function ToolsTab({ config, update, f, at }: { config: AgentConfig; update: (c: AgentConfig) => void; f: FormProps; at: (path: string) => ValidationIssue[] }) {
  const { tools } = f.ctx;
  const workflows = useResource<WorkflowsResponse>('/api/workflows').data?.workflows ?? [];
  const kits = useResource<{ kits: KitSummary[] }>('/api/agent-kits');
  const actions = useResource<ActionsResponse>(config.tools.some((t) => t.kind === 'action') ? '/api/actions' : null).data?.actions ?? [];
  const words = {
    connection: (id: string) => tools?.connections.find((c) => c.id === id)?.name ?? id,
    preset: (id: string) => tools?.presets.find((p) => p.id === id)?.title ?? id,
    workflow: (id: string) => workflows.find((w) => w.id === id)?.name ?? id,
    kit: (id: string) => kits.data?.kits.find((k) => k.id === id)?.name ?? id,
    action: (id: string) => actions.find((a) => a.id === id)?.title ?? id,
  };
  const ro = f.ctx.readOnly;
  return (
    <div className="space-y-3">
      <p className="text-note text-muted">What the agent may call. A tool set to Inherit follows the approval rule on the Authority tab.</p>
      {config.tools.length === 0 && <p className="rounded-box border border-dashed border-rule-strong p-3 text-body text-muted">No tools yet. Add one below; an agent needs at least a tool, knowledge or memory.</p>}
      <ul className="space-y-2">
        {config.tools.map((t, i) => {
          const w = toolWord(t, words);
          const preset = t.kind === 'http' ? tools?.presets.find((p) => p.id === t.presetId) : undefined;
          return (
            <li key={t.id} data-tool={t.id} className="space-y-2 rounded-box border border-rule-strong bg-paper p-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><div className="truncate text-body font-medium">{w.title}</div><div className="truncate text-note text-muted">{w.sub}{preset && needsConnection(preset, tools, t.kind === 'http' ? t.connectionId : undefined) ? ' · needs connection' : ''}</div></div>
                {!ro && <Button tone="quiet" aria-label={`Remove ${w.title}`} onClick={() => update(removeTool(config, t.id))}><X aria-hidden className="size-4" /></Button>}
              </div>
              <label className="flex items-center gap-2 text-note text-muted">Approval
                <select aria-label={`Approval for ${w.title}`} className={`${SELECT} w-40!`} disabled={ro} value={t.approval} onChange={(e) => update(setApproval(config, t.id, e.target.value as AgentTool['approval']))}>
                  {APPROVAL_CHOICES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                </select>
              </label>
              {t.kind === 'code' && <CodeEditor tool={t} readOnly={ro} onPatch={(p) => update(patchTool(config, t.id, p))} />}
              {t.kind === 'request' && <RequestEditor tool={t} readOnly={ro} onPatch={(p) => update(patchTool(config, t.id, p))} />}
              <Inline list={at(`${i}`)} />
            </li>
          );
        })}
      </ul>
      <Inline list={at('').filter((i) => /\/tools$/.test(i.pointer))} />
      {!ro && <ToolAdder config={config} tools={tools} workflowId={f.workflowId} onAdd={(t) => update(addTool(config, t))} readOnly={ro} />}
      {!ro && config.tools.some((t) => t.kind !== 'kit') && <SaveKit config={config} onSaved={() => void kits.reload()} />}
    </div>
  );
}
