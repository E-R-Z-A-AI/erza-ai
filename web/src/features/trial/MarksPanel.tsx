import { useRef, useState } from 'react';
import { TRIAL_MARKS, type TrialMarkRow, type TrialResponse } from '../../../../contracts/api.ts';
import { Bidi, StateText } from '../../shared/ui.tsx';
import { MARK } from './look.ts';
import { MarkControl } from './MarkControl.tsx';
import { ReadingLine } from './ReadingLine.tsx';
import { SessionLine } from './SessionLine.tsx';

// The person's verdicts beside the numbers: how many of each, the finished sessions still waiting, and the latest notes.
export function MarksPanel({ data, onMarked, onGo }: { data: TrialResponse; onMarked: () => void; onGo: (view: string, projectId?: string | null) => void }) {
  const { counts, finished, waiting, notes } = data.marks;
  const marked = TRIAL_MARKS.reduce((n, m) => n + counts[m], 0);
  const [held, setHeld] = useState<Record<string, TrialMarkRow>>({});
  // The server's order, mixed first, as first seen: a row marked during this visit stays in place so a note can follow the tap.
  const seen = useRef<string[]>([]);
  for (const r of waiting) if (!seen.current.includes(r.sessionId)) seen.current.push(r.sessionId);
  const rows = [...waiting.filter((r) => !held[r.sessionId]), ...Object.values(held)].sort((a, z) => seen.current.indexOf(a.sessionId) - seen.current.indexOf(z.sessionId));
  return (
    <section aria-labelledby="trial-marks" className="min-w-0 surface rounded-panel shadow-card">
      <header className="border-b border-rule px-4 py-3">
        <h2 id="trial-marks" className="text-heading font-semibold text-ink">Your marks</h2>
        <p className="mt-0.5 text-meta text-muted">
          {marked} of {finished} finished chat{finished === 1 ? '' : 's'} marked in this period
          {marked > 0 && <>: {TRIAL_MARKS.map((m, i) => <span key={m}>{i > 0 && ', '}<StateText look={{ ...MARK[m], label: `${counts[m]} ${MARK[m].label.toLowerCase()}` }} /></span>)}</>}.
        </p>
      </header>
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-2">
        <div className="min-w-0 px-4 py-3">
          <h3 className="text-label font-semibold text-faint">Waiting for your mark</h3>
          {rows.length > 0 && <p className="mt-0.5 text-meta text-muted">Chats ERZA reads as mixed come first: your mark tells it the most there.</p>}
          {rows.length === 0
            ? <p className="mt-1.5 text-meta text-muted">{finished ? 'Every finished chat in this period has a mark.' : 'No chat finished in this period.'}</p>
            : (
              <ul className="mt-1 divide-y divide-rule">
                {rows.map((r) => (
                  <li key={r.sessionId} className="space-y-2 py-2.5">
                    <SessionLine r={r} onGo={onGo} />
                    <ReadingLine reading={r.reading} />
                    <MarkControl sessionId={r.sessionId} mark={r.mark} noteChars={data.noteChars} label={`Mark ${r.title || 'this chat'}`} onSaved={(mark) => { setHeld((h) => ({ ...h, [r.sessionId]: { ...r, mark } })); onMarked(); }} />
                  </li>
                ))}
              </ul>
            )}
        </div>
        <div className="min-w-0 border-rule px-4 py-3 max-lg:border-t lg:border-s">
          <h3 className="text-label font-semibold text-faint">Latest notes</h3>
          {notes.length === 0
            ? <p className="mt-1.5 text-meta text-muted">No mark in this period has a note yet.</p>
            : (
              <ul className="mt-1 divide-y divide-rule">
                {notes.map((r) => (
                  <li key={r.sessionId} className="space-y-1 py-2.5">
                    <div className="text-meta"><StateText look={MARK[r.mark!.mark]} /></div>
                    <Bidi as="p" className="text-body text-ink">{r.mark!.note}</Bidi>
                    <SessionLine r={r} onGo={onGo} />
                  </li>
                ))}
              </ul>
            )}
        </div>
      </div>
    </section>
  );
}
