import { ArrowRight, ChevronDown, Inbox } from 'lucide-react';
import type { PersonalStatus, PersonalStatusItem, SessionStatus } from '../../../../contracts/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { sessionLook, type StateLook } from '../../shared/status.ts';
import { Bay, Bidi, Pending, StateCell, Strip, When } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const STATUS_EVENTS = ['session-started', 'session-settled', 'inbox-changed'] as const;

function Rows({ items, look, onOpen }: { items: PersonalStatusItem[]; look: (i: PersonalStatusItem) => StateLook; onOpen: (i: PersonalStatusItem) => void }) {
  return items.map((i, n) => (
    <Strip key={`${i.sessionId ?? i.title}-${n}`} state={<StateCell look={look(i)} size="sm" />} label={i.title} onSelect={() => onOpen(i)}>
      <div className="min-w-0 flex-1 px-3 py-1.5">
        <Bidi line className="line-clamp-1 text-item">{i.title}</Bidi>
        <div className="flex flex-wrap gap-x-2 text-meta text-muted">{i.project && <Bidi>{i.project}</Bidi>}{i.at && <When at={i.at} />}</div>
      </div>
    </Strip>
  ));
}

// What is waiting, running and recently finished, before anything is asked.
export function StatusPanel({ onGo }: { onGo: (view: string, projectId?: string | null) => void }) {
  const status = useResource<PersonalStatus>('/api/personal/status');
  const { reload } = status;
  useLiveRefresh(STATUS_EVENTS, () => { void reload(); });
  const s = status.data;
  if (!s) return <Pending error={status.error} failed="What is going on could not be read" onRetry={() => void reload()} label="Reading what is going on…" shape="rows" rows={3} />;
  const session = (i: PersonalStatusItem) => sessionLook(i.status as SessionStatus, null, i.unanswered);
  const open = (i: PersonalStatusItem) => { if (i.sessionId && i.projectId) { openSessionNext(i.projectId, i.sessionId); onGo('sessions', i.projectId); } };
  if (!s.waitingTotal && !s.running.length && !s.finished.length) {
    return <section aria-label="What is going on"><p className="rounded-panel border border-dashed border-rule-strong px-4 py-3 text-body text-muted">Nothing is waiting for you, running or finished yet.</p></section>;
  }
  return (
    <section aria-label="What is going on" className="space-y-3">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body">
        {s.waitingTotal > 0
          ? <button type="button" onClick={() => onGo('inbox')} className="inline-flex min-h-7 items-center gap-1 font-medium text-ink hover:text-live"><Inbox aria-hidden className="size-4 text-warn" />Waiting for you ({s.waitingTotal})<ArrowRight aria-hidden className="size-3.5" /></button>
          : <span className="text-muted">Nothing is waiting for you.</span>}
        {s.running.length === 0 && <span className="text-muted">Nothing is running.</span>}
      </p>
      {s.running.length > 0 && (
        <Bay title="Running" count={s.running.length} empty="Nothing is running.">
          <Rows items={s.running} look={session} onOpen={open} />
        </Bay>
      )}
      {s.finished.length > 0 && (
        <details className="group">
          <summary className="flex min-h-7 cursor-pointer items-center gap-2 text-note text-muted select-none hover:text-ink">
            <ChevronDown aria-hidden className="size-3.5 transition-transform group-not-open:-rotate-90" />Show finished chats<span className="text-faint">{s.finished.length}</span>
          </summary>
          <div className="mt-2"><Bay title="Finished recently" count={s.finished.length} empty=""><Rows items={s.finished} look={session} onOpen={open} /></Bay></div>
        </details>
      )}
    </section>
  );
}
