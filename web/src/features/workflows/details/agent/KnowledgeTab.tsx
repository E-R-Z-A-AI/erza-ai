import { BookOpen, FileText, Search, X } from 'lucide-react';
import type { Knowledge, KnowledgeSourcesResponse } from '../../../../../../contracts/workflow-agent.ts';
import type { ValidationIssue } from '../../../../../../contracts/workflows.ts';
import { Button } from '../../../../shared/ui.tsx';
import { useResource } from '../../../../shared/useResource.ts';
import { Inline, Row, SELECT } from '../issues.tsx';
import type { FormProps } from '../forms.ts';
import { addKnowledge, removeKnowledge, setKnowledge, type AgentConfig } from './agentModel.ts';

const ADD: { value: string; label: string; make: () => Knowledge }[] = [
  { value: 'project', label: 'A project index', make: () => ({ kind: 'project' }) },
  { value: 'documents', label: 'Documents', make: () => ({ kind: 'documents' }) },
];

export function KnowledgeTab({ config, update, f, at, plain = false }: { plain?: boolean; config: AgentConfig; update: (c: AgentConfig) => void; f: FormProps; at: (path: string) => ValidationIssue[] }) {
  const sources = useResource<KnowledgeSourcesResponse>('/api/workflow-knowledge-sources').data;
  const projects = sources?.projects ?? [];
  const documents = sources?.documents ?? [];
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name ?? id;
  const ro = f.ctx.readOnly;
  return (
    <div className="space-y-3">
      <p className="text-note text-muted">{plain ? "Where the answer is looked up. It only reads; it never changes these. Leave it empty to search the run's project, or everything." : "What the agent may read and search. It only reads; it never changes these."}</p>
      {config.knowledge.length === 0 && !plain && <p className="rounded-box border border-dashed border-rule-strong p-3 text-body text-muted">No knowledge sources. Without one, the agent knows only your instructions and its tools.</p>}
      <ul className="space-y-2">
        {config.knowledge.map((k, i) => (
          <li key={i} data-knowledge={k.kind} className="space-y-2 rounded-box border border-rule-strong bg-paper p-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="flex items-center gap-1.5 text-body font-medium"><BookOpen aria-hidden className="size-4 text-muted" />{k.kind === 'project' ? 'Project index' : k.kind === 'documents' ? 'Documents' : 'Vector store'}</span>
              {!ro && <Button tone="quiet" aria-label={`Remove source ${i + 1}`} onClick={() => update(removeKnowledge(config, i))}><X aria-hidden className="size-4" /></Button>}
            </div>
            {k.kind === 'project' && (
              <Row label="Project" htmlFor={`wf-${f.node}-k${i}`} hint="Leave it on any project to search all of them.">
                <select id={`wf-${f.node}-k${i}`} className={SELECT} disabled={ro} value={k.projectId ?? ''} onChange={(e) => update(setKnowledge(config, i, e.target.value ? { kind: 'project', projectId: e.target.value } : { kind: 'project' }))}>
                  <option value="">Any project</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  {k.projectId && !projects.some((p) => p.id === k.projectId) && <option value={k.projectId}>{k.projectId}</option>}
                </select>
              </Row>
            )}
            {k.kind === 'documents' && (
              <fieldset className="space-y-1">
                <legend className="text-label font-medium text-faint">Only these files <span className="font-normal">(none ticked: all indexed documents)</span></legend>
                {documents.length === 0 && <p className="text-note text-muted">No indexed documents yet. Index a project's files in Knowledge first.</p>}
                <ul className="max-h-48 space-y-0.5 overflow-y-auto">
                  {documents.map((d) => {
                    const on = (k.ids ?? []).includes(d.id);
                    const next = on ? (k.ids ?? []).filter((x) => x !== d.id) : [...(k.ids ?? []), d.id];
                    return (
                      <li key={d.id}>
                        <label className="flex min-w-0 items-center gap-2 text-body">
                          <input type="checkbox" disabled={ro} checked={on} onChange={() => update(setKnowledge(config, i, next.length ? { kind: 'documents', ids: next } : { kind: 'documents' }))} />
                          <span className="min-w-0 truncate" dir="auto" title={d.path}>{d.path}</span>
                          <span className="shrink-0 text-note text-faint">{projectName(d.projectId)}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            )}
            {k.kind === 'vector' && <p className="text-note text-muted">Store {k.storeId}. {sources?.storesNote ?? 'Vector stores are not available yet.'}</p>}
            <Inline list={at(`${i}`)} />
          </li>
        ))}
      </ul>
      {config.knowledge.length > 0 && !plain && (
        <div className="space-y-1.5" data-knowledge-tools>
          <p className="text-label font-medium text-faint">What the agent can do with them</p>
          <ul className="space-y-1">
            <li data-knowledge-tool="search" className="flex items-start gap-2 text-body"><Search aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" /><span>Search<span className="block text-note text-muted">Finds the best passages and says where they came from.</span></span></li>
            <li data-knowledge-tool="read_document">
              <label className="flex items-start gap-2 text-body"><input type="checkbox" className="mt-0.5 size-4 shrink-0" disabled={ro} checked={config.readDocuments !== false} onChange={(e) => { const { readDocuments: _r, ...rest } = config; update((e.target.checked ? rest : { ...rest, readDocuments: false }) as AgentConfig); }} />
                <FileText aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" /><span>Read a whole document<span className="block text-note text-muted">Opens one document from these sources in full, in parts when it is long, so it can count rows or check every line.</span></span></label>
            </li>
          </ul>
        </div>
      )}
      {!ro && (
        <select aria-label="Add a knowledge source" className={SELECT} value="" onChange={(e) => { const a = ADD.find((x) => x.value === e.target.value); if (a) update(addKnowledge(config, a.make())); }}>
          <option value="">Add a source…</option>
          {ADD.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
        </select>
      )}
    </div>
  );
}
