import { Bot, ChevronRight, Cog, RefreshCw, User } from 'lucide-react';
import { useState } from 'react';
import { AUDIT_AREAS, type AuditActor, type AuditChain, type AuditResponse, type ProjectListItem } from '../../../../contracts/api.ts';
import { exactly } from '../../shared/format.ts';
import { projectName } from '../../shared/personalSpace.ts';
import type { StateLook } from '../../shared/status.ts';
import { Bay, Bidi, Button, Facts, Filter, Notice, PageHeader, ProjectMark, SearchInput, StateText, Strip, When } from '../../shared/ui.tsx';
import { useKept } from '../../shared/useKept.ts';
import { useResource } from '../../shared/useResource.ts';
import { inRange, matches, RANGES, sentenceOf } from './activityText.ts';

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const AREA_NAME: Record<string, string> = { mcp: 'MCP', sessions: 'Chats', providers: 'Model services' };
const areaLabel = (area: string) => AREA_NAME[area] ?? sentence(area);

const ACTOR: Record<AuditActor, StateLook> = {
  person: { label: 'You', tone: 'neutral', icon: User },
  agent: { label: 'Agent', tone: 'neutral', icon: Bot },
  app: { label: 'ERZA', tone: 'neutral', icon: Cog },
};

function ChainState({ chain }: { chain: AuditChain }) {
  if (chain.anchored === 'empty') return <Notice tone="neutral" title="Nothing recorded yet">Every approval, chat, connection and setting change is written here as it happens, each entry sealed to the one before.</Notice>;
  if (!chain.ok) return <Notice tone="bad" title={`The log was altered at entry ${chain.firstBrokenSeq}`}>{chain.problem} That entry and every one after it cannot be trusted.</Notice>;
  return (
    <Notice tone="ok" title="The log is intact">
      {chain.rows === 1 ? 'The one entry is' : `All ${chain.rows} entries are`} as they were written{chain.anchored === 'rotated' ? ', counted from the oldest entry still kept; older ones were rotated away.' : ', from the very first one.'}{chain.problem ? ` ${chain.problem}` : ''}
    </Notice>
  );
}

// Everything that changed what an agent may do, or what the app holds, in one hash-chained record.
export function ActivityView({ projects }: { projects: ProjectListItem[] | null }) {
  const [area, setArea] = useKept('activity:area', '');
  const [projectId, setProjectId] = useKept('activity:project', '');
  const query = new URLSearchParams({ ...(area ? { area } : {}), ...(projectId ? { projectId } : {}) }).toString();
  const { data, error, reload } = useResource<AuditResponse>(`/api/audit${query ? `?${query}` : ''}`);
  const nameOf = (id: string) => projectName(id, projects);
  const [search, setSearch] = useKept('activity:search', '');
  const [range, setRange] = useKept('activity:range', '');
  const needle = search.trim().toLocaleLowerCase();
  const now = new Date();
  const rows = (data?.rows ?? []).filter((r) => inRange(r.at, range, now) && matches(r, r.projectId ? nameOf(r.projectId) : null, needle));

  return (
    <div className="space-y-6">
      <PageHeader title="Activity" sub="What you, your agents and ERZA changed, newest first: approvals, chats, connections, projects, memory and more. Each entry is sealed to the one before it, so a changed or missing entry shows."
        actions={<Button icon={RefreshCw} onClick={() => void reload()}>Refresh</Button>} />
      {error && <Notice tone="bad" title="Activity did not load" onRetry={() => void reload()}>{error}</Notice>}
      {data && <ChainState chain={data.chain} />}
      <div className="flex flex-wrap items-end gap-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Search what happened" label="Search activity" />
        <Filter label="When" value={range} onChange={setRange} all="Any time" options={RANGES.map((r) => ({ value: r.value, label: r.label }))} />
        <Filter label="Area" value={area} onChange={setArea} options={AUDIT_AREAS.map((a) => ({ value: a, label: areaLabel(a) }))} />
        <Filter label="Project" value={projectId} onChange={setProjectId} options={(projects ?? []).map((p) => ({ value: p.id, label: p.name }))} />
      </div>
      {data && (
        <Bay title="Entries" count={rows.length} empty="No entries match these filters.">
          {rows.map((r) => (
            <Strip key={r.seq} state={<StateText look={ACTOR[r.actor] ?? ACTOR.app} />}>
              <details className="group/entry min-w-0 flex-1 px-3 py-1">
                <summary className="flex cursor-pointer list-none items-baseline gap-2 select-none [&::-webkit-details-marker]:hidden">
                  <ChevronRight aria-hidden className="size-3.5 shrink-0 translate-y-0.5 text-faint transition-transform group-open/entry:rotate-90 rtl:-scale-x-100" />
                  <Bidi className="min-w-0 flex-1 text-body text-ink">{sentenceOf(r, r.projectId ? nameOf(r.projectId) : null)}</Bidi>
                  <When at={r.at} className="shrink-0 text-meta text-faint tabular-nums" />
                </summary>
                <div className="mt-2 mb-1 ps-5">
                  <Facts rows={[
                    ['Detail', <Bidi key="d" className="break-words">{r.detail || '—'}</Bidi>],
                    ['Area', areaLabel(r.area)],
                    ['Result', r.outcome || '—'],
                    ['Project', r.projectId ? <ProjectMark key="p" id={r.projectId} name={nameOf(r.projectId)} /> : '—'],
                    ['Entry', `${r.seq} · ${exactly(r.at)}`],
                  ]} />
                </div>
              </details>
            </Strip>
          ))}
        </Bay>
      )}
    </div>
  );
}
