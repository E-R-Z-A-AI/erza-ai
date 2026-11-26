import { LayoutTemplate, Trash2, Upload, Workflow } from 'lucide-react';
import { useState } from 'react';
import type { CapabilitiesResponse } from '../../../../contracts/api.ts';
import type { WorkflowClientsResponse, WorkflowResponse, WorkflowsResponse } from '../../../../contracts/workflows.ts';
import { api } from '../../shared/api.ts';
import { CAPABILITIES_PATH } from '../../shared/capabilities.ts';
import { Bay, Bidi, Button, EmptyState, Filter, Notice, PageHeader, Pending, Strip, Tabs, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { openApp } from '../connections/index.ts';
import { Builder } from './Builder.tsx';
import { DeleteWorkflow } from './DeleteWorkflow.tsx';
import { NewWorkflow, type NewWorkflowInput } from './NewWorkflow.tsx';
import { ImportDialog } from './publish/ImportDialog.tsx';
import { TemplateGallery } from './templates/TemplateGallery.tsx';
import { RunsInProjectHelp } from './project-link/RunsInProjectHelp.tsx';
import { useProjectNames } from './project-link/useProjectNames.ts';
import { TypeBadge } from './TypeBadge.tsx';
import { isSystem, TYPES, typeOf, type WorkflowType } from './types.ts';
import { SampleBadge, useSample } from '../sample/index.ts';

type Filter = 'all' | WorkflowType | 'team';
const UNBOUND = '__none';

export function WorkflowsView({ projectId, workflowId, nodeId, onGo }: { projectId: string; workflowId: string | null; nodeId: string | null; onGo: (view: string, projectId?: string | null) => void }) {
  const [here, setHere] = useState<'project' | 'all'>('all');
  const list = useResource<WorkflowsResponse>(workflowId ? null : here === 'project' && projectId ? `/api/workflows?project=${encodeURIComponent(projectId)}` : '/api/workflows');
  const clients = useResource<WorkflowClientsResponse>(workflowId ? null : '/api/workflow-clients');
  const caps = useResource<CapabilitiesResponse>(CAPABILITIES_PATH).data;
  const sample = useSample();
  const [filter, setFilter] = useState<Filter>('all');
  const [byProject, setByProject] = useState('');
  const { projects, nameOf } = useProjectNames();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doomed, setDoomed] = useState<{ id: string; name: string } | null>(null);
  const [dialog, setDialog] = useState<'templates' | 'import' | null>(null);
  const open = (id: string) => { window.location.hash = `/workflows/${projectId}/${id}`; };

  if (workflowId) return <Builder key={workflowId} projectId={projectId} workflowId={workflowId} nodeId={nodeId} onBack={() => onGo('workflows', projectId || null)} onConnect={(service) => { openApp(service ?? null); onGo('apps'); }} />;

  const create = async (input: NewWorkflowInput) => {
    setBusy(true); setError(null);
    try { open((await api<WorkflowResponse>('/api/workflows', { method: 'POST', body: { ...input, ...(projectId ? { projectId } : {}) } })).workflow.id); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const canCreate = caps?.scopes.some((s) => s.resources.workflows?.includes('change')) ?? false;
  const all = list.data?.workflows ?? [];
  const shown = all.filter((w) => (filter === 'all' || (filter === 'team' ? !!w.team : typeOf(w) === filter)) && (!byProject || (byProject === UNBOUND ? !w.projectId : w.projectId === byProject)));
  const teams = all.filter((w) => w.team).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Workflows" sub="Steps that run one after another: a persona writes, you approve, another reviews, the card moves."
        actions={canCreate ? <><Button icon={LayoutTemplate} onClick={() => setDialog('templates')}>Start from a template</Button><Button icon={Upload} onClick={() => setDialog('import')}>Import</Button></> : undefined} />
      <RunsInProjectHelp />
      {canCreate && <NewWorkflow clients={clients.data?.clients ?? []} busy={busy} onCreate={(i) => void create(i)} />}
      {error && <Notice tone="bad" title="Not created">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
        {list.data && all.length > 0 && (
          <Tabs label="Workflow type" value={filter} onChange={setFilter}
            tabs={[{ value: 'all', label: 'All', count: all.length }, ...TYPES.map((t) => ({ value: t.value, label: t.label, count: all.filter((w) => typeOf(w) === t.value).length })), ...(teams ? [{ value: 'team' as const, label: 'Teams', count: teams }] : [])]} />
        )}
        {list.data && all.length > 0 && <Filter label="Filter by project" value={byProject} onChange={setByProject} all="All projects" options={[{ value: UNBOUND, label: 'Any project' }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />}
        {projectId && <label className="flex items-center gap-2 text-item text-muted"><input type="checkbox" checked={here === 'project'} onChange={(e) => setHere(e.target.checked ? 'project' : 'all')} />This project only</label>}
      </div>
      {!list.data ? <Pending error={list.error} failed="Workflows did not load" onRetry={() => void list.reload()} label="Loading workflows…" shape="rows" />
        : all.length === 0 ? <EmptyState icon={Workflow} title="No workflows yet">Name one above to start with a first step and an end.</EmptyState>
        : (
          <>
            {shown.length === 0 ? <EmptyState icon={Workflow} title={byProject ? 'No workflow here' : 'None of this type yet'}>{byProject ? 'Nothing matches this project. Choose All projects to see every workflow.' : filter === 'team' ? 'Start one from a persona team template.' : filter === 'system' ? 'ERZA adds its own here when it first needs one.' : 'Choose this type when you create one above.'}</EmptyState> : (
              <Bay title={filter === 'all' ? 'Your workflows' : filter === 'team' ? 'Team workflows' : `${TYPES.find((t) => t.value === filter)!.label} workflows`} count={shown.length}>
                {shown.map((w) => (
                  <Strip key={w.id} state={<span className="text-note text-muted">{w.publishedVersionId ? (w.active ? 'Live' : 'Switched off') : 'Draft'}</span>} onSelect={() => open(w.id)} label={w.name}
                    actions={canCreate && !isSystem(w) ? <Button tone="quiet" icon={Trash2} aria-label={`Delete ${w.name}`} title="Delete" onClick={() => setDoomed({ id: w.id, name: w.name })} /> : undefined}>
                    <span className="font-medium">{w.name}</span>
                    {sample.workflow(w.id) && <SampleBadge className="sm:ms-3" />}
                    <TypeBadge workflow={w} className="sm:ms-3" />
                    <span data-workflow-project className="text-note text-muted sm:ms-3">{w.projectId ? <>In <Bidi>{nameOf(w.projectId)}</Bidi></> : 'Any project'}</span>
                    {w.team && <span className="rounded-full bg-bubble px-2.5 text-label text-muted sm:ms-3">Team</span>}
                    <When at={w.updatedAt} className="text-note text-muted sm:ms-3" />
                  </Strip>
                ))}
              </Bay>
            )}
          </>
        )}
      <DeleteWorkflow workflow={doomed} onClose={() => setDoomed(null)} onDeleted={() => { setDoomed(null); void list.reload(); }} />
      <TemplateGallery open={dialog === 'templates'} onClose={() => setDialog(null)} onCreated={(id) => { setDialog(null); open(id); }} />
      <ImportDialog open={dialog === 'import'} onClose={() => setDialog(null)} onImported={(id) => { setDialog(null); open(id); }} />
    </div>
  );
}
