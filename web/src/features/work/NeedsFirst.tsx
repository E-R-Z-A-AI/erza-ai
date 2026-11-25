import { Hourglass } from 'lucide-react';
import { useState } from 'react';
import type { BoardCard, BoardCardRow } from '../../../../contracts/board.ts';
import { Button, Filter, INPUT } from '../../shared/ui.tsx';
import { boardApi } from './boardApi.ts';

// Found mid-work that something else must come first: pick a card, or name a new one.
export function NeedsFirst({ projectId, card, rows, prefix, changed }: { projectId: string; card: BoardCard; rows: BoardCardRow[]; prefix: string; changed: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (card.status === 'done') return null;
  const choices = rows.filter((r) => r.id !== card.id && r.status !== 'done' && !card.blockedBy.includes(r.id) && r.parentId !== card.id).map((r) => ({ value: r.id, label: `${prefix}-${r.number} ${r.title}` }));
  const send = async (body: { cardId: string } | { title: string }) => {
    setBusy(true); setError(null);
    try {
      const made = await boardApi.needsFirst(projectId, card.id, body);
      setTitle(''); setOpen(false);
      setNote(made.kitUntouched ? 'The kit task was not changed: its own "needs" list stays as it is. Edit the task if it should wait too.' : null);
      await changed();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section aria-label="Needs something first" className="space-y-2">
      {!open && <Button tone="quiet" icon={Hourglass} onClick={() => setOpen(true)}>Needs something first</Button>}
      {open && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (title.trim()) void send({ title: title.trim() }); }}>
          {choices.length > 0 && <Filter label="Wait for a card on the board" value="" all="Choose a card" onChange={(id) => { if (id) void send({ cardId: id }); }} options={choices} className="max-w-full" />}
          <label className="block text-label font-medium text-faint">Or a new card for it
            <input value={title} dir="auto" onChange={(e) => setTitle(e.target.value)} placeholder="What has to happen first?" className={INPUT} />
          </label>
          <div className="flex gap-1.5">
            <Button type="submit" tone="primary" busy={busy} disabled={!title.trim()}>Add and wait for it</Button>
            <Button tone="quiet" onClick={() => setOpen(false)}>Cancel</Button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="text-note text-bad">{error}</p>}
      {note && <p className="text-note text-muted">{note}</p>}
    </section>
  );
}
