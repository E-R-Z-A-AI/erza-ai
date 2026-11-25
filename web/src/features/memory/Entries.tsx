import { CheckCircle2, CircleSlash, FilePlus2, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { MEMORY_KINDS, type MemoryEntry, type MemoryKind, type MemoryKitResponse, type MemoryResponse, type MemoryUse, type ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { takeFocus } from '../../shared/draft.ts';
import { isPersonalSpace } from '../../shared/personalSpace.ts';
import type { StateLook } from '../../shared/status.ts';
import { toast } from '../../shared/toast.tsx';
import { Bidi, Button, EmptyState, INPUT, SearchInput, StateText, When, cx } from '../../shared/ui.tsx';
import { useKept } from '../../shared/useKept.ts';
import { bodyOf, draftOf, EntryFields, Segmented, type Draft } from './EntryFields.tsx';
import { SaveToKit } from './KitPanel.tsx';
import { History } from './History.tsx';
import { isFiltering, matches, NO_FILTER, type MemoryFilter } from './Filters.tsx';
import { KIND_HINT, KIND_ICON, KIND_PLURAL, originOfEntry, toldIds, type Act } from './model.ts';
import { OriginRows, ProjectLabel, UsedLine } from './Origin.tsx';

const TOLD = { label: 'Told', tone: 'ok' as const, icon: CheckCircle2, hint: 'Fits the budget: new chats in this project are told it' };
const PAST = { label: 'Past the budget', tone: 'warn' as const, icon: CircleSlash, hint: 'Older than what fits: chats are not told it until newer ones go' };
const GONE = { label: 'Never told', tone: 'neutral' as const, icon: CircleSlash, hint: 'Its project was removed' };
const empty = (kind: MemoryKind = 'fact'): Draft => ({ text: '', kind, why: '', alternative: '', everywhere: true });

export function Entries({ data, project, projects, busy, act, kit, onKitWritten, filter, onFilter }: {
  data: MemoryResponse; project: ProjectListItem | null; projects: ProjectListItem[] | null; busy: string | null; act: Act; filter: MemoryFilter; onFilter: (f: MemoryFilter) => void;
  kit: MemoryKitResponse | null; onKitWritten: (kit: MemoryKitResponse) => void;
}) {
  const [draft, setDraft] = useState<Draft>(empty);
  const [query, setQuery] = useKept('memory:query', '');
  const [kind, setKind] = useKept<MemoryKind | 'any'>('memory:kind', 'any');
  const relevant = data.entries.filter((e) => !project || e.projectId === null || e.projectId === project.id);
  const removed = projects ? data.entries.filter((e) => e.projectId !== null && !isPersonalSpace(e.projectId) && !projects.some((p) => p.id === e.projectId)) : [];
  const inFilter = (e: MemoryEntry) => matches(filter, { projectId: e.projectId, by: originOfEntry(e).by });
  const personal = project ? data.entries.filter((e) => isPersonalSpace(e.projectId) && inFilter(e)) : [];
  // Which entries a session is told only makes sense for one project; without one, none is marked.
  const told = project ? new Set(toldIds(relevant, data.budget.contextChars)) : null;
  const q = query.trim().toLocaleLowerCase();
  const shown = relevant.filter((e) => (kind === 'any' || e.kind === kind) && inFilter(e)
    && (!q || [e.text, e.why, e.alternative].some((t) => t?.toLocaleLowerCase().includes(q))));
  const add = () => act('add', () => api<MemoryResponse>('/api/memory/entries', { method: 'POST', body: { ...bodyOf(draft, project), ...(project ? {} : { projectId: null }) } }))
    .then((ok) => ok && setDraft(empty(draft.kind)));
  const filtering = kind !== 'any' || isFiltering(filter) || q !== '';
  // A memory picked in the palette is brought into view and focused.
  useEffect(() => {
    const id = takeFocus('memory');
    const row = id ? document.getElementById(`memory-${id}`) : null;
    row?.scrollIntoView({ block: 'center' });
    row?.focus();
  }, []);

  return (
    <section aria-label="Remembered" className="space-y-4">
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="flex items-baseline gap-2 text-heading font-semibold">{project ? <>Remembered for <Bidi>{project.name}</Bidi></> : 'Remembered'}<span className="text-body font-normal text-faint">{relevant.length}</span></h2>
        </div>
        <form aria-label="Remember something" className="space-y-3 surface rounded-panel p-3" onSubmit={(e) => { e.preventDefault(); if (draft.text.trim()) void add(); }}>
          <div className="flex gap-2">
            <label className="min-w-0 flex-1">
              <span className="sr-only">{draft.kind === 'decision' ? 'What was decided' : 'What to remember'}</span>
              <input value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} dir="auto" maxLength={data.budget.entryChars} placeholder="Remember that…" className={cx('bidi', INPUT)} />
            </label>
            <Button type="submit" tone="primary" icon={Plus} busy={busy === 'add'} disabled={!draft.text.trim()}>Remember</Button>
          </div>
          {draft.text.trim() !== '' && (
            <>
              <EntryFields draft={draft} onChange={setDraft} project={project} max={data.budget.entryChars} idPrefix="new-memory" withText={false} />
              <p className="text-meta text-faint">{KIND_HINT[draft.kind]}</p>
            </>
          )}
        </form>
        {relevant.length > 0 && (
          <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
            <SearchInput value={query} onChange={setQuery} placeholder="Search what you remembered" label="Search memories" />
            <Segmented label="Kind" value={kind} onChange={setKind}
              options={[{ value: 'any' as const, label: 'All kinds' }, ...MEMORY_KINDS.map((k) => ({ value: k, label: `${KIND_PLURAL[k]} ${relevant.filter((e) => e.kind === k).length}`, icon: KIND_ICON[k] }))]} />
          </div>
        )}
        {relevant.length === 0 ? (
          <EmptyState icon={KIND_ICON.decision} title="Nothing remembered yet">
            Write a decision with its reason, a lesson, a preference or a fact above, press Remember on any reply in a chat, or accept what ERZA proposes
            after a chat finishes. Chats are told the newest first, up to {data.budget.contextChars.toLocaleString()} characters.
          </EmptyState>
        ) : shown.length === 0 ? (
          <div className="rounded-panel border border-dashed border-rule-strong px-4 py-3 text-body text-muted">Nothing matches{filtering && <> — <button type="button" className="text-live hover:underline" onClick={() => { setQuery(''); setKind('any'); onFilter(NO_FILTER); }}>clear the filters</button></>}.</div>
        ) : MEMORY_KINDS.map((k) => {
          const group = shown.filter((e) => e.kind === k);
          if (!group.length) return null;
          const Icon = KIND_ICON[k];
          return (
            <section key={k} aria-label={KIND_PLURAL[k]} className="space-y-2">
              <h3 className="flex items-center gap-2 text-caption font-semibold text-muted"><Icon aria-hidden className="size-3.5" />{KIND_PLURAL[k]}<span className="font-normal text-faint">{group.length}</span></h3>
              <ol className="overflow-hidden surface rounded-panel">
                {group.map((e) => <Entry key={e.id} entry={e} project={project} projects={projects} use={data.usage[e.id]} told={told ? (told.has(e.id) ? TOLD : PAST) : null} busy={busy === e.id} act={act} max={data.budget.entryChars} kit={kit} onKitWritten={onKitWritten} />)}
              </ol>
            </section>
          );
        })}
      </div>

      {personal.length > 0 && (
        <section aria-label="In your personal space" className="space-y-2">
          <h2 className="flex items-baseline gap-2 text-heading font-semibold">In your personal space<span className="text-body font-normal text-faint">{personal.length}</span></h2>
          <p className="text-meta text-muted">Told only to conversations in the personal space, never to this project.</p>
          <ol className="overflow-hidden surface rounded-panel">
            {personal.map((e) => <Entry key={e.id} entry={e} project={null} projects={projects} use={data.usage[e.id]} told={null} busy={busy === e.id} act={act} max={data.budget.entryChars} kit={null} onKitWritten={onKitWritten} />)}
          </ol>
        </section>
      )}

      <History entries={data.history} busy={busy} act={act} />

      {removed.length > 0 && (
        <section aria-label="From a removed project" className="space-y-2">
          <h2 className="flex items-baseline gap-2 text-heading font-semibold">From a removed project<span className="text-body font-normal text-faint">{removed.length}</span></h2>
          <p className="text-meta text-muted">Kept when their project was removed, and told to no chat until you move them.</p>
          <ol className="overflow-hidden surface rounded-panel">
            {removed.filter(inFilter).map((e) => <Entry key={e.id} entry={e} project={project} projects={projects} use={data.usage[e.id]} removed told={GONE} busy={busy === e.id} act={act} max={data.budget.entryChars} kit={null} onKitWritten={onKitWritten} />)}
          </ol>
        </section>
      )}
    </section>
  );
}

function Entry({ entry, project, projects, use, removed = false, told, busy, act, max, kit, onKitWritten }: {
  entry: MemoryEntry; project: ProjectListItem | null; projects: ProjectListItem[] | null; use: MemoryUse | undefined; removed?: boolean; told: StateLook | null; busy: boolean; act: Act; max: number;
  kit: MemoryKitResponse | null; onKitWritten: (kit: MemoryKitResponse) => void;
}) {
  const [editing, setEditing] = useState<Draft | null>(null);
  const [toKit, setToKit] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const url = `/api/memory/entries/${entry.id}`;
  const scopeProject = removed ? null : project;
  return (
    <li id={`memory-${entry.id}`} tabIndex={-1} className="relative grid grid-cols-[1.25rem_minmax(0,1fr)] focus:bg-live-soft focus:outline-none gap-x-3 border-b border-rule px-4 py-3 last:border-b-0 sm:grid-cols-[6.5rem_1.25rem_minmax(0,1fr)_auto]">
      <When at={entry.createdAt} className="hidden pt-0.5 text-meta text-faint tabular-nums sm:block" />
      <span aria-hidden className="relative flex justify-center pt-2"><span className="size-2 rounded-full bg-ink/70 ring-4 ring-paper" /></span>
      <div className="min-w-0 space-y-1.5">
        {editing === null ? (
          <>
            <p dir="auto" className="bidi text-item break-words whitespace-pre-wrap">{entry.text}</p>
            {entry.why && <Bidi as="p" className="text-body text-muted">Reason: {entry.why}</Bidi>}
            {entry.alternative && <Bidi as="p" className="text-body text-muted">Not chosen: {entry.alternative}</Bidi>}
            <OriginRows o={originOfEntry(entry)} text={entry.text} />
          </>
        ) : (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act(entry.id, () => api<MemoryResponse>(url, { method: 'PATCH', body: bodyOf(editing, scopeProject) })).then((ok) => ok && setEditing(null)); }}
            onKeyDown={(e) => { if (e.key === 'Escape') setEditing(null); }}>
            <EntryFields draft={editing} onChange={setEditing} project={scopeProject} max={max} idPrefix={`edit-${entry.id}`} autoFocus />
            <div className="flex gap-2">
              <Button type="submit" icon={Save} busy={busy} disabled={!editing.text.trim()}>Save</Button>
              <Button tone="quiet" icon={X} onClick={() => setEditing(null)}>Cancel</Button>
            </div>
          </form>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-faint">
          <When at={entry.createdAt} className="sm:hidden" />
          <ProjectLabel id={entry.projectId} projects={projects} />
          <UsedLine use={use} />
          {told && <StateText look={told} />}
          {saved && <span role="status" className="inline-flex items-center gap-1 text-ok"><CheckCircle2 aria-hidden className="size-3.5" />Saved to <code className="text-faint">{saved}</code></span>}
        </div>
        {toKit && project && <SaveToKit entry={entry} project={project} onCancel={() => setToKit(false)} onDone={(w) => { setToKit(false); setSaved(w.path); onKitWritten(w.kit); }} />}
      </div>
      {editing === null && (
        <div className="col-start-2 mt-2 flex flex-wrap items-start gap-1 sm:col-start-4 sm:mt-0">
          {removed && project && <Button tone="quiet" busy={busy} onClick={() => void act(entry.id, () => api<MemoryResponse>(url, { method: 'PATCH', body: { projectId: project.id } }))}>Move to <Bidi>{project.name}</Bidi></Button>}
          {removed && <Button tone="quiet" busy={busy} onClick={() => void act(entry.id, () => api<MemoryResponse>(url, { method: 'PATCH', body: { projectId: null } }))}>Move to every project</Button>}
          {entry.kind === 'decision' && kit?.installed && project && !removed && !toKit && <Button tone="quiet" icon={FilePlus2} onClick={() => setToKit(true)} title={`Writes a decision record into ${project.name}'s .agents/decisions/`}>Save to kit</Button>}
          <Button tone="quiet" icon={Pencil} aria-label="Edit this memory" onClick={() => setEditing(draftOf(entry))} />
          <Button tone="quiet" icon={Trash2} busy={busy} aria-label="Forget this memory" onClick={() => void act(entry.id, () => api<MemoryResponse>(url, { method: 'DELETE' })).then((ok) => ok && toast({
            title: 'Memory forgotten', detail: entry.text,
            undo: () => act('add', () => api<MemoryResponse>('/api/memory/entries', { method: 'POST', body: { kind: entry.kind, text: entry.text, why: entry.why, alternative: entry.alternative, projectId: entry.projectId } })),
          }))} />
        </div>
      )}
    </li>
  );
}
