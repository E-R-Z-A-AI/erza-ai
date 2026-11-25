import { useEffect, useState } from 'react';
import { TRIAL_MARKS, type TrialMark, type TrialMarkResponse, type TrialSessionMark } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { TONE_FILL } from '../../shared/status.ts';
import { toastError } from '../../shared/toast.tsx';
import { cx, INPUT } from '../../shared/ui.tsx';
import { MARK } from './look.ts';

// One tap marks a finished session; the same tap again takes the mark back. The note is optional and saved on Enter or leaving it.
export function MarkControl({ sessionId, mark, noteChars, label, onSaved }: { sessionId: string; mark: TrialSessionMark | null; noteChars: number; label: string; onSaved: (m: TrialSessionMark | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(mark?.note ?? '');
  useEffect(() => setNote(mark?.note ?? ''), [mark?.note]);

  const save = async (next: TrialMark | null, text = note) => {
    setBusy(true);
    try { onSaved((await api<TrialMarkResponse>(`/api/trial/marks/${encodeURIComponent(sessionId)}`, { method: 'PUT', body: { mark: next, note: text } })).mark); }
    catch (error) { toastError('Could not save the mark', error); }
    finally { setBusy(false); }
  };
  const keepNote = () => { if (mark && note.trim() !== (mark.note ?? '')) void save(mark.mark, note); };

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <div role="group" aria-label={label} className="inline-flex gap-1">
        {TRIAL_MARKS.map((m) => {
          const look = MARK[m];
          const on = mark?.mark === m;
          const Icon = look.icon;
          return (
            <button key={m} type="button" aria-pressed={on} disabled={busy} onClick={() => void save(on ? null : m)}
              title={on ? `Marked ${look.label.toLowerCase()}; press again to take the mark back` : `Mark ${look.label.toLowerCase()}`}
              className={cx('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-note font-semibold transition-colors disabled:opacity-50',
                on ? cx('border-transparent', TONE_FILL[look.tone]) : 'border-rule-strong bg-paper text-muted hover:bg-raised hover:text-ink')}>
              <Icon aria-hidden className="size-4" strokeWidth={2.25} />{look.label}
            </button>
          );
        })}
      </div>
      {mark && (
        <label className="min-w-0 flex-1 basis-56">
          <span className="sr-only">Note for this mark</span>
          <input value={note} maxLength={noteChars} dir="auto" placeholder="A short note, if you like" disabled={busy}
            onChange={(e) => setNote(e.target.value)} onBlur={keepNote} onKeyDown={(e) => { if (e.key === 'Enter') keepNote(); }}
            className={cx('bidi h-8', INPUT)} />
        </label>
      )}
    </div>
  );
}
