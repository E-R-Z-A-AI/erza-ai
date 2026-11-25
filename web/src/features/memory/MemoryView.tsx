import { CheckCircle2, MinusCircle, PauseCircle } from 'lucide-react';
import { useState } from 'react';
import type { MemoryKitResponse, MemoryResponse, PersonalResponse, ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { saveDraft } from '../../shared/draft.ts';
import { projectName } from '../../shared/personalSpace.ts';
import { Notice, PageHeader, Pending, StateCell } from '../../shared/ui.tsx';
import { useKept } from '../../shared/useKept.ts';
import { useResource } from '../../shared/useResource.ts';
import { Entries } from './Entries.tsx';
import { FilterBar, matches, NO_FILTER, type MemoryFilter } from './Filters.tsx';
import { downloadText, memoryMarkdown } from './exportMemory.ts';
import { ImportPanel } from './ImportPanel.tsx';
import { interviewPrompt } from './interview.ts';
import { KitPanel } from './KitPanel.tsx';
import { originOfEntry, originOfProposal, type Act } from './model.ts';
import { ProfileCard } from './ProfileCard.tsx';
import { ProposedList, RejectedLine } from './Proposed.tsx';
import { ToldPanel } from './ToldPanel.tsx';

const MEMORY_SUB = 'Who you are, what was decided and what you prefer: every chat is told this before its request, in Claude and in Codex alike.';

// What every session is told about the person, kept as files they own, so any tool pointed at the folder reads it too.
export function MemoryView({ project, projects, onGo }: { project: ProjectListItem | null; projects: ProjectListItem[] | null; onGo: (view: string, projectId?: string | null) => void }) {
  const { data, error: loadError, replace, reload } = useResource<MemoryResponse>('/api/memory');
  const kit = useResource<MemoryKitResponse>(project ? `/api/memory/kit/${project.id}` : null);
  const [filter, setFilter] = useKept<MemoryFilter>('memory:filter', NO_FILTER);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act: Act = async (label, run) => {
    setBusy(label); setError(null);
    try { replace(await run()); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(null); }
  };

  if (!data) return <div className="space-y-6"><PageHeader title="Memory" sub={MEMORY_SUB} /><Pending error={loadError} failed="Memory did not load" onRetry={() => void reload()} label="Loading memory…" shape="rows" rows={5} /></div>;
  const nameOf = (id: string | null) => (id === null ? 'All projects' : projectName(id, projects));
  // Always in the personal space: a profile is about the person, not about whichever project is open.
  const interview = async () => {
    try {
      const { project: space } = await api<PersonalResponse>('/api/personal', { method: 'POST' });
      saveDraft(space.id, interviewPrompt(data.identityPath, data.identity.trim() !== ''));
      onGo('personal');
    } catch (e) { setError((e as Error).message); }
  };
  const excluded = project ? data.excludedProjects.includes(project.id) : false;
  const look = data.paused ? { label: 'Paused', tone: 'warn' as const, icon: PauseCircle }
    : excluded ? { label: 'Off here', tone: 'neutral' as const, icon: MinusCircle } : { label: 'In use', tone: 'ok' as const, icon: CheckCircle2 };
  const here = data.proposed.filter((p) => !project || p.projectId === null || p.projectId === project.id || !projects?.some((x) => x.id === p.projectId));
  const visible = here.filter((p) => matches(filter, { projectId: p.projectId, by: originOfProposal(p).by }));
  const choices = [...here.map((p) => ({ projectId: p.projectId, by: originOfProposal(p).by })), ...data.entries.filter((e) => !project || e.projectId === null || e.projectId === project.id).map((e) => ({ projectId: e.projectId, by: originOfEntry(e).by }))];

  return (
    <div className="space-y-6">
      <PageHeader title="Memory" sub={MEMORY_SUB} />
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23rem]">
        <div className="min-w-0 space-y-6">
          <FilterBar items={choices} filter={filter} onChange={setFilter} projects={projects} />
          {visible.length > 0 && (
            <ProposedList proposals={visible} project={project} projects={projects} max={data.budget.entryChars} busy={busy} act={act}
              onAcceptAll={() => void act('accept-all', async () => {
                let last = data;
                for (const p of visible.filter((p) => !p.supersedes?.length)) last = await api<MemoryResponse>(`/api/memory/proposed/${p.id}/accept`, { method: 'POST' });
                return last;
              })}
              onRejectAll={() => void act('reject-all', async () => {
                let last = data;
                for (const p of visible) last = await api<MemoryResponse>(`/api/memory/proposed/${p.id}/reject`, { method: 'POST' });
                return last;
              })} />
          )}
          <Entries data={data} project={project} projects={projects} busy={busy} act={act} kit={kit.data} onKitWritten={kit.replace} filter={filter} onFilter={setFilter} />
          <RejectedLine count={data.rejected} onClear={async () => replace(await api<MemoryResponse>('/api/memory/rejected', { method: 'DELETE' }))} />
          <ProfileCard data={data} busy={busy === 'identity'} onSave={(identity) => act('identity', () => api<MemoryResponse>('/api/memory/identity', { method: 'PUT', body: { identity } }))}
            interview={() => void interview()} />
        </div>
        <aside aria-label="Memory status and project kit" className="min-w-0 space-y-6 xl:sticky xl:top-6">
          <ToldPanel data={data} project={project} busy={busy} act={act} state={<StateCell look={look} size="sm" />}
            onExport={() => downloadText(`erza-memory-${new Date().toISOString().slice(0, 10)}.md`, memoryMarkdown(data, nameOf))} />
          <ImportPanel onFinished={reload} />
          {project && <KitPanel project={project} kit={kit.data} error={kit.error} onGo={onGo} />}
        </aside>
      </div>
    </div>
  );
}
