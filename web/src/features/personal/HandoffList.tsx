import { ArrowUpRight, Check, ChevronDown, Play, X } from 'lucide-react';
import { useState } from 'react';
import type { PersonalHandoff, PersonalHandoffsResponse, SessionCreatedResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { openSessionNext } from '../../shared/draft.ts';
import { Bidi, Button, cx, Notice, ProjectMark, TEXTAREA, When } from '../../shared/ui.tsx';

interface Started { projectId: string; projectName: string; sessionId: string }

function Handoff({ handoff, onDone, onStarted }: { handoff: PersonalHandoff; onDone: () => void; onStarted: (s: Started) => void }) {
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState(handoff.request);
  const [busy, setBusy] = useState<'start' | 'dismiss' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = `handoff-${handoff.id}`;
  const act = async (which: 'start' | 'dismiss') => {
    setBusy(which); setError(null);
    try {
      if (which === 'start') {
        const r = await api<SessionCreatedResponse>(`/api/personal/handoffs/${handoff.id}/confirm`, { method: 'POST', body: { request } });
        onStarted({ projectId: handoff.projectId, projectName: handoff.projectName, sessionId: r.session.id });
      } else await api<PersonalHandoffsResponse>(`/api/personal/handoffs/${handoff.id}`, { method: 'DELETE' });
      onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  return (
    <li className="surface rounded-panel shadow-card">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start gap-2 rounded-panel px-3 py-2.5 text-start transition-colors hover:bg-raised">
        <span className="min-w-0 flex-1 space-y-0.5">
          <ProjectMark id={handoff.projectId} name={<Bidi className="text-meta text-muted">{handoff.projectName}</Bidi>} className="min-w-0" />
          <Bidi line className="block text-item text-ink">{handoff.title}</Bidi>
          <span className="block text-label text-faint">Not started · proposed <When at={handoff.createdAt} /></span>
        </span>
        <ChevronDown aria-hidden className={cx('mt-0.5 size-4 shrink-0 text-faint transition-transform', open && 'rotate-180')} />
        <span className="sr-only">{open ? 'Hide the request' : 'Read the request'}</span>
      </button>
      {open && (
        <div id={id} className="space-y-2.5 border-t border-rule px-3 pt-2.5 pb-3">
          <label htmlFor={`${id}-text`} className="block text-label text-faint">What it will send, as your first message there</label>
          <textarea id={`${id}-text`} value={request} onChange={(e) => setRequest(e.target.value)} rows={5} dir="auto" className={TEXTAREA} />
          {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" icon={Play} busy={busy === 'start'} disabled={busy !== null || !request.trim()} onClick={() => void act('start')}>
              Start in <Bidi>{handoff.projectName}</Bidi>
            </Button>
            <Button tone="quiet" icon={X} busy={busy === 'dismiss'} disabled={busy !== null} onClick={() => void act('dismiss')}>Dismiss</Button>
          </div>
        </div>
      )}
    </li>
  );
}

// Work a personal conversation proposed for a project: nothing runs there until the person presses Start.
export function HandoffList({ handoffs, onChanged, onGo }: { handoffs: PersonalHandoff[]; onChanged: () => void; onGo: (view: string, projectId?: string | null) => void }) {
  const [started, setStarted] = useState<Started | null>(null);
  if (!handoffs.length && !started) return null;
  const open = (s: Started) => { openSessionNext(s.projectId, s.sessionId); onGo('sessions', s.projectId); };
  return (
    <section aria-label="Waiting for you to start" className="space-y-2">
      {handoffs.length > 0 && (
        <h2 className="flex items-baseline gap-2 px-1 text-note text-ink">
          Waiting for you to start<span className="font-normal text-faint">{handoffs.length}</span>
        </h2>
      )}
      {started && (
        <div role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-note text-muted">
          <Check aria-hidden className="size-4 text-ok" />Started in <Bidi>{started.projectName}</Bidi>
          <button type="button" onClick={() => open(started)} className="inline-flex items-center gap-1 text-live hover:underline">Open it<ArrowUpRight aria-hidden className="size-3.5" /></button>
        </div>
      )}
      {handoffs.length > 0 && <ul className="space-y-2">{handoffs.map((h) => <Handoff key={h.id} handoff={h} onDone={onChanged} onStarted={setStarted} />)}</ul>}
    </section>
  );
}
