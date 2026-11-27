import { useDeferredValue, useState } from 'react';
import { SCOPE_GROUPS, type ProjectListItem, type ProjectScope, type ScopedValue, type ScopeGroup } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { SourceChip } from '../../shared/SourceChip.tsx';
import { toast, toastError } from '../../shared/toast.tsx';
import { Bay, Bidi, Button, Notice, PageHeader, Pending, SearchInput } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { matchesExtra, matchesRow, matchesTitle, EXTRA_WORDS, type ExtraGroup } from './projectSearch.ts';
import { PersonOnly } from './PersonOnly.tsx';
import { ProjectHostChecks } from './ProjectHostChecks.tsx';
import { ProjectIsolation } from './ProjectIsolation.tsx';
import { ProjectPrivateHosts } from './ProjectPrivateHosts.tsx';
import { ProjectRoutingSlot } from './ProjectRoutingSlot.tsx';
import { ProjectSettingsEdit } from './ProjectSettingsEdit.tsx';
import { ProjectTriggers } from './ProjectTriggers.tsx';
import { ProjectAutonomy } from './ProjectAutonomy.tsx';
import { ProjectUnattendedWait } from './ProjectUnattendedWait.tsx';

const TITLE: Record<ScopeGroup, string> = { team: 'Who works here', spend: 'Spending', knowledge: 'What it knows', connections: 'Connections', board: 'Board', safety: 'Safety' };
const LIMIT_OF: Record<string, string> = { 'spend.budget': 'monthlyUsdCap', 'spend.models': 'allowedModels' };
const REVIEW_LIMIT = 'board.review';
const READER_GROUP: Record<string, ScopeGroup> = { spend: 'spend', knowledge: 'knowledge', connections: 'connections', board: 'board', safety: 'safety', personas: 'team', background: 'knowledge', apps: 'connections' };

function Row({ row, projectId, onChanged }: { row: ScopedValue; projectId: string; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const inline = row.id in LIMIT_OF || row.id === REVIEW_LIMIT;
  const resetUrl = row.id.startsWith('team.persona.') ? `/api/personas/${row.id.slice('team.persona.'.length)}/placement/${projectId}` : `/api/projects/${projectId}/limits/${LIMIT_OF[row.id]}`;
  const reset = async () => {
    try { await (row.id === REVIEW_LIMIT ? api(`/api/projects/${projectId}`, { method: 'PATCH', body: { agile: { reviewLimit: null } } }) : api(resetUrl, { method: 'DELETE' })); toast({ title: `Back to ${row.inherited ?? 'your default'}` }); onChanged(); } catch (e) { toastError('Could not reset', e); }
  };
  return (
    <li className="py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1 basis-64">
          <div className="text-item font-medium">{row.label}</div>
          <div className="text-body text-muted"><Bidi>{row.shown}</Bidi></div>
        </div>
        <SourceChip from={row.from} lockedBy={row.lockedBy} />
        <div className="flex gap-2">
          {inline
            ? <Button disabled={!!row.lockedBy} onClick={() => setEditing(!editing)} className="min-h-[44px]" aria-label={`Change ${row.label}`}>Change</Button>
            : <a href={row.link} aria-label={`Open ${row.label}`} className="inline-flex min-h-[44px] items-center rounded-full border border-rule px-3.5 text-meta font-medium">Open</a>}
          {row.reset && !row.lockedBy && <Button tone="quiet" onClick={() => void reset()} className="min-h-[44px]" aria-label={`Reset ${row.label}`}>Reset</Button>}
        </div>
      </div>
      {row.reset && row.inherited && <p className="mt-0.5 text-meta text-faint">Reset goes back to: {row.inherited}</p>}
      {editing && <ProjectSettingsEdit projectId={projectId} rowId={row.id} shown={row.shown} onDone={() => { setEditing(false); onChanged(); }} />}
    </li>
  );
}

export function ProjectSettings({ project, onChanged }: { project: ProjectListItem; onChanged: () => void }) {
  const scope = useResource<ProjectScope>(`/api/projects/${project.id}/scope`);
  const [query, setQuery] = useState('');
  const words = useDeferredValue(query).trim().toLowerCase();
  const changed = () => { void scope.reload(); onChanged(); };
  if (!scope.data) return <div className="space-y-4"><PageHeader title="Project settings" /><Pending error={scope.error} failed="Could not read this project's settings" onRetry={() => void scope.reload()} label="Reading the settings…" shape="rows" rows={8} /></div>;
  const unreadIn = new Set(scope.data.unread.map((u) => READER_GROUP[u]));
  const extra = (g: ExtraGroup) => matchesExtra(g, words);
  const shownGroups = SCOPE_GROUPS.map((group) => {
    const all = scope.data!.values.filter((v) => v.group === group);
    const rows = matchesTitle(TITLE[group], words) ? all : all.filter((v) => matchesRow(v, words));
    return { group, rows, unread: unreadIn.has(group) };
  }).filter((g) => g.rows.length || (g.unread && !words));
  const nothing = !!words && !shownGroups.length && !!(Object.keys(EXTRA_WORDS) as ExtraGroup[]).some(extra);
  return (
    <div className="space-y-6">
      <PageHeader title="Project settings" sub={<>What <Bidi>{project.name}</Bidi> changes, and where every other value comes from. Anything not set here follows your defaults.</>} />
      <div className="flex" onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}><SearchInput value={query} onChange={setQuery} placeholder="Search these settings by name or what they do" label="Search project settings" /></div>
      {nothing && <Bay title="Search results" count={0} empty="No setting matches. Try fewer words.">{null}</Bay>}
      {shownGroups.map(({ group, rows }) => {
        return (
          <section key={group} aria-labelledby={`ps-${group}`} className="space-y-1">
            <h2 id={`ps-${group}`} className="text-heading font-semibold">{TITLE[group]}</h2>
            <ul aria-label={TITLE[group]} className="divide-y divide-rule border-y border-rule">
              {rows.map((row) => <Row key={row.id} row={row} projectId={project.id} onChanged={changed} />)}
            </ul>
            {unreadIn.has(group) && !words && <Notice tone="bad" title="Could not read this" onRetry={() => void scope.reload()}>It is not shown as a default because it is unknown.</Notice>}
          </section>
        );
      })}
      <div hidden={!extra('isolation')}><PersonOnly><ProjectIsolation key={JSON.stringify([project.isolation ?? {}, project.unattendedAllow ?? []])} project={project} onChanged={onChanged} /></PersonOnly></div>
      <div hidden={!extra('triggers')}><ProjectTriggers project={project} onChanged={onChanged} /></div>
      <div hidden={!extra('autonomy')}><PersonOnly><ProjectAutonomy project={project} onChanged={onChanged} /></PersonOnly></div>
      <div hidden={!extra('hostChecks')}><PersonOnly><ProjectHostChecks project={project} onChanged={onChanged} /></PersonOnly></div>
      <div hidden={!extra('unattendedWait')}><PersonOnly><ProjectUnattendedWait project={project} onChanged={onChanged} /></PersonOnly></div>
      <div hidden={!extra('privateHosts')}><PersonOnly><ProjectPrivateHosts key={JSON.stringify(project.privateHosts ?? [])} project={project} onChanged={onChanged} /></PersonOnly></div>
      <div hidden={!extra('routing')}><ProjectRoutingSlot projectId={project.id} /></div>
    </div>
  );
}
