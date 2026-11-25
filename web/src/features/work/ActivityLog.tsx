import { useState } from 'react';
import type { BoardActivity } from '../../../../contracts/board.ts';
import { Bidi, Button, TEXTAREA, When, cx } from '../../shared/ui.tsx';
import { boardApi } from './boardApi.ts';
import { STATUS_WORDS } from './columns.ts';

const WHO: Record<BoardActivity['actor']['kind'], string> = { person: 'You', agent: 'An agent', erza: 'ERZA', app: 'ERZA' };

function what(a: BoardActivity): string {
  const { data } = a;
  if (a.kind === 'status' && typeof data.note === 'string') return data.note;
  if (a.kind === 'status') return data.from ? `moved the card from ${STATUS_WORDS[data.from as keyof typeof STATUS_WORDS] ?? data.from} to ${STATUS_WORDS[data.to as keyof typeof STATUS_WORDS] ?? data.to}` : 'added the card';
  if (a.kind === 'review' && data.anyway) return `approved it anyway: ${String(data.reason)}`;
  if (a.kind === 'field' && data.field === 'start-override') return `started it past the ${data.code === 'spend-full' ? 'money' : 'review'} limit: ${String(data.reason)}`;
  if (a.kind === 'field' && data.waived) return `set a criterion aside: ${String(data.reason)}`;
  if (a.kind === 'field' && data.anyway) return `started it anyway while it waited for ${String(data.waitingFor)}`;
  if (a.kind === 'field') return `changed ${String(data.field)}`;
  if (a.kind === 'run') return `saw a chat end: ${String(data.outcome)}`;
  return a.kind;
}

// Comments in the person's words, and one line for everything else that happened to the card.
export function ActivityLog({ projectId, cardId, activity, more, changed }: { projectId: string; cardId: string; activity: BoardActivity[]; more: boolean; changed: () => Promise<unknown> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setBusy(true); setError(null);
    try { await boardApi.comment(projectId, cardId, t); setText(''); await changed(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section aria-label="Activity" className="space-y-3">
      <h3 className="text-heading font-semibold">Activity</h3>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <label className="block"><span className="sr-only">Comment</span>
          <textarea value={text} dir="auto" rows={2} onChange={(e) => setText(e.target.value)} placeholder="Write a comment" className={cx(TEXTAREA, 'text-body')} />
        </label>
        <Button type="submit" busy={busy} disabled={!text.trim()}>Comment</Button>
        {error && <p role="alert" className="text-note text-bad">{error}</p>}
      </form>
      <ol className="space-y-2">
        {activity.map((a) => (
          <li key={a.id} className="space-y-0.5 text-body">
            {a.kind === 'comment' ? <><p className="text-note text-muted">{WHO[a.actor.kind]} commented · <When at={a.at} /></p><Bidi as="p" className="break-words text-ink">{a.text}</Bidi></>
              : <p className="text-note text-muted">{WHO[a.actor.kind]} {what(a)} · <When at={a.at} /></p>}
          </li>
        ))}
      </ol>
      {more && <p className="text-note text-faint">Older entries are kept; the latest are shown.</p>}
    </section>
  );
}
