import { Check, CheckCheck, Pencil, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MemoryProposal, MemoryResponse, ProjectListItem, TurnEnded } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, Notice, When, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { bodyOf, draftOf, EntryFields, type Draft } from './EntryFields.tsx';
import { KIND_ICON, KIND_LABEL, originOfProposal, PROPOSED_ID, SOURCE_NAME, type Act } from './model.ts';
import { OriginRows, ProjectLabel } from './Origin.tsx';

const TURN_ENDED: Record<TurnEnded, string> = { failed: 'failed', limited: 'stopped at a limit', 'command-failed': 'ended on a failed command' };

function ProposalRow({ p, project, projects, max, busy, act, showSession }: { p: MemoryProposal; project: ProjectListItem | null; projects: ProjectListItem[] | null; max: number; busy: string | null; act: Act; showSession: boolean }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const url = `/api/memory/proposed/${p.id}`;
  // The proposal's own project is the scope offered when editing; a different open project is not.
  const scopeProject = project && p.projectId === project.id ? project : null;
  const Icon = KIND_ICON[p.kind];
  return (
    <li className="space-y-2 bg-paper px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
        <span className="inline-flex items-center gap-1.5 font-medium text-ink"><Icon aria-hidden className="size-3.5" />{KIND_LABEL[p.kind]}</span>
        <span>{SOURCE_NAME[p.source]}</span>
        {showSession && <ProjectLabel id={p.projectId} projects={projects} />}
        <When at={p.createdAt} />
      </div>
      {p.hiddenRemoved && <p className="text-meta text-muted">Contained hidden characters, removed.</p>}
      {p.steering && <p className="text-meta text-warn">Reads like an instruction to an agent: {p.steering} It came from your own words; keep it only if you meant it as a memory.</p>}
      {p.rejectedBefore && <p className="text-meta text-muted">You rejected this before; it came up again in {p.rejectedBefore} more chats.</p>}
      {p.turnEnded && <p className="text-meta text-muted">From a turn that {TURN_ENDED[p.turnEnded]}.</p>}
      {draft === null ? (
        <>
          <Bidi as="p" className="text-item break-words whitespace-pre-wrap">{p.text}</Bidi>
          {p.why && <Bidi as="p" className="text-body text-muted">Reason: {p.why}</Bidi>}
          {p.alternative && <Bidi as="p" className="text-body text-muted">Not chosen: {p.alternative}</Bidi>}
          <OriginRows o={originOfProposal(p)} text={p.text} />
          {p.replaces && <Bidi as="p" className="text-body text-warn">Replaces: {p.replaces.text} <span className="text-meta text-muted">({p.replaces.reason})</span></Bidi>}
          <div className="flex flex-wrap gap-2">
            <Button icon={Check} busy={busy === p.id} onClick={() => void act(p.id, () => api<MemoryResponse>(`${url}/accept`, { method: 'POST' }))}>{p.replaces ? 'Replace it' : 'Remember'}</Button>
            {p.replaces && <Button tone="quiet" busy={busy === p.id} onClick={() => void act(p.id, () => api<MemoryResponse>(`${url}/accept`, { method: 'POST', body: { supersedes: [] } }))}>Keep both</Button>}
            {p.personaId && <Button tone="quiet" busy={busy === p.id} onClick={() => void act(p.id, () => api<MemoryResponse>(`${url}/accept`, { method: 'POST', body: { persona: true } }))}>Remember for {p.personaName ?? 'the persona'}</Button>}
            <Button tone="quiet" icon={Pencil} onClick={() => setDraft(draftOf(p))}>Edit first</Button>
            <Button tone="quiet" icon={X} disabled={busy === p.id} onClick={() => void act(p.id, () => api<MemoryResponse>(`${url}/reject`, { method: 'POST' }))}>Not this</Button>
          </div>
        </>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act(p.id, () => api<MemoryResponse>(`${url}/accept`, { method: 'POST', body: bodyOf(draft, scopeProject) })); }}
          onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null); }}>
          <EntryFields draft={draft} onChange={setDraft} project={scopeProject} max={max} idPrefix={`proposal-${p.id}`} autoFocus />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" tone="primary" icon={Check} busy={busy === p.id} disabled={!draft.text.trim()}>Remember</Button>
            <Button tone="quiet" onClick={() => setDraft(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </li>
  );
}

export function ProposedList({ proposals, project, projects = null, max, busy, act, onAcceptAll, onRejectAll, showSession = true, embedded = false }: {
  proposals: MemoryProposal[]; project: ProjectListItem | null; projects?: ProjectListItem[] | null; max: number; busy: string | null; act: Act; onAcceptAll: () => void; onRejectAll?: () => void; showSession?: boolean; embedded?: boolean;
}) {
  return (
    <section id={PROPOSED_ID} tabIndex={-1} aria-label="To remember" className={cx('focus-visible:outline-2 focus-visible:outline-live', embedded ? '-mx-4 border-y border-rule' : 'overflow-hidden surface rounded-panel')}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="flex items-baseline gap-2 text-heading font-semibold">To remember<span className="text-body font-normal text-faint">{proposals.length}</span></h2>
          <p className="text-meta text-muted">Found in your finished chats and any history you import. None of it reaches a chat until you remember it.</p>
        </div>
        {proposals.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {onRejectAll && <Button tone="quiet" icon={X} busy={busy === 'reject-all'} disabled={busy === 'accept-all'} onClick={onRejectAll}>Leave all out</Button>}
            <Button icon={CheckCheck} busy={busy === 'accept-all'} disabled={busy === 'reject-all'} onClick={onAcceptAll}>Remember all</Button>
          </div>
        )}
      </div>
      <ul className="divide-y divide-rule">
        {proposals.map((p) => <ProposalRow key={p.id} p={p} project={project} projects={projects} max={max} busy={busy} act={act} showSession={showSession} />)}
      </ul>
    </section>
  );
}

// The session panel's notice: only what this session found, rechecked while ERZA is still looking.
export function ProposedNotice({ sessionId, project, onGo }: { sessionId: string; project: ProjectListItem | null; onGo?: (view: string) => void }) {
  const { data, reload, replace } = useResource<MemoryResponse>('/api/memory');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const looking = data?.proposing.includes(sessionId) ?? false;
  useEffect(() => {
    if (!looking) return;
    const timer = setTimeout(() => void reload(), settings.sessionPollMs);
    return () => clearTimeout(timer);
  }, [looking, data, reload]);
  if (!data) return null;
  const mine = data.proposed.filter((p) => p.sessionId === sessionId);
  if (looking && !mine.length) return <p role="status" className="text-meta text-faint">Looking for anything worth remembering…</p>;
  if (!mine.length) return null;
  const act: Act = async (label, run) => {
    setBusy(label); setError(null);
    try { replace(await run()); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(null); }
  };
  return (
    <div className="space-y-2">
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      <ProposedList proposals={mine} project={project} max={data.budget.entryChars} busy={busy} act={act} showSession={false} embedded
        onAcceptAll={() => void act('accept-all', () => api<MemoryResponse>('/api/memory/proposed/accept-all', { method: 'POST', body: { sessionId } }))} />
      {onGo && <button type="button" className="text-meta text-live hover:underline" onClick={() => onGo('memory')}>Open Memory</button>}
    </div>
  );
}

// Held until the toast's time runs out, so Undo needs nothing from the server.
export function RejectedLine({ count, onClear }: { count: number; onClear: () => Promise<unknown> }) {
  const [clearing, setClearing] = useState(false);
  if (!count || clearing) return null;
  const clear = () => {
    setClearing(true);
    toast({ title: 'Rejected suggestions cleared', detail: 'They may be suggested again.', undo: () => setClearing(false), commit: async () => { try { await onClear(); } finally { setClearing(false); } } });
  };
  return (
    <p className="text-meta text-faint">
      {count === 1 ? '1 rejected suggestion is' : `${count} rejected suggestions are`} not offered again.{' '}
      <button type="button" className="text-live hover:underline" onClick={clear}>Clear</button>
    </p>
  );
}
