import { useState } from 'react';
import type { HandoffRecordResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Button, INPUT, When, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

// What a fresh session or a compaction is told first: the goal, where the work stands, and the decisions kept word for word.
export function HandoffRecordPanel({ sessionId, refreshKey }: { sessionId: string; refreshKey: number }) {
  const { data, reload } = useResource<HandoffRecordResponse>(`/api/sessions/${sessionId}/handoff-record?k=${refreshKey}`);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const record = data?.record;
  if (!record) return null;
  const keep = async () => {
    setBusy(true); setError(null);
    try { await api(`/api/sessions/${sessionId}/decisions`, { method: 'POST', body: { text } }); setText(''); await reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section aria-label="Handoff record" className="space-y-2 border-t border-rule pt-3 text-note">
      <h3 className="text-label font-semibold text-ink">Handoff record <span className="font-mono font-normal text-faint">{record.id}</span></h3>
      <p className="text-muted">Written after every finished turn. A fresh chat reads it before the conversation, so the decisions below are not lost. Updated <When at={record.updatedAt} />.</p>
      {record.state.stoppedAt && <p><span className="text-muted">Where it stopped: </span><Bidi>{record.state.stoppedAt}</Bidi></p>}
      <div>
        <div className="text-muted">Decisions{record.decisions.length ? '' : ': none kept yet'}</div>
        {record.decisions.length > 0 && <ul className="mt-1 space-y-1">{record.decisions.map((d) => <li key={d.at} className="ps-2"><Bidi>{d.text}</Bidi>{d.why && <span className="text-muted"> because <Bidi>{d.why}</Bidi></span>}</li>)}</ul>}
      </div>
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void keep(); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} dir="auto" aria-label="A decision to keep word for word" placeholder="Keep a decision word for word" className={cx('h-8 min-w-0 flex-1', INPUT)} />
        <Button type="submit" busy={busy} disabled={!text.trim()}>Keep</Button>
      </form>
      {error && <p role="alert" className="text-bad">{error}</p>}
      {record.archive.length > 0 && <p className="text-faint">{record.archive.length} earlier state{record.archive.length === 1 ? '' : 's'} kept in the archive for review; never sent to an agent.</p>}
    </section>
  );
}
