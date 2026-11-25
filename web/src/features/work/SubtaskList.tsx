import { Plus } from 'lucide-react';
import { useState } from 'react';
import type { BoardCard, BoardCardRow } from '../../../../contracts/board.ts';
import { Bidi, Button, INPUT, cx } from '../../shared/ui.tsx';
import { boardApi } from './boardApi.ts';
import { STATUS_WORDS } from './columns.ts';

// One level of sub-tasks: each is a card of its own, so it can be started, reviewed and marked done on its own.
export function SubtaskList({ projectId, card, subtasks, parent, prefix, open, changed }: {
  projectId: string; card: BoardCard; subtasks: BoardCardRow[]; parent: BoardCardRow | null; prefix: string; open: (id: string) => void; changed: () => Promise<unknown>;
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    const title = text.trim();
    if (!title) return;
    setError(null);
    try { await boardApi.create(projectId, { title, parentId: card.id }); setText(''); await changed(); } catch (e) { setError((e as Error).message); }
  };
  if (card.parentId) {
    return (
      <section aria-label="Part of" className="space-y-1.5">
        <h3 className="text-heading font-semibold">Part of</h3>
        {parent ? <button type="button" onClick={() => open(parent.id)} className="text-start text-body text-ink hover:text-live"><span className="font-mono text-meta text-faint">{prefix}-{parent.number}</span> <Bidi>{parent.title}</Bidi></button> : <p className="text-note text-faint">Another card.</p>}
      </section>
    );
  }
  return (
    <section aria-label={card.kind === 'epic' ? 'Cards in this epic' : 'Sub-tasks'} className="space-y-2">
      <h3 className="text-heading font-semibold">{card.kind === 'epic' ? 'Cards' : 'Sub-tasks'}{subtasks.length > 0 && <span className="ms-2 text-body font-normal text-faint">{subtasks.filter((s) => s.status === 'done').length}/{subtasks.length}</span>}</h3>
      <ul className="space-y-1.5">
        {subtasks.map((s) => (
          <li key={s.id} className="flex items-center gap-2 text-body">
            <span className="font-mono text-meta text-faint">{prefix}-{s.number}</span>
            <button type="button" onClick={() => open(s.id)} className={cx('min-w-0 flex-1 text-start break-words hover:text-live', s.status === 'done' ? 'text-muted line-through' : 'text-ink')}><Bidi>{s.title}</Bidi></button>
            <span className="text-caption text-muted">{STATUS_WORDS[s.status]}</span>
          </li>
        ))}
      </ul>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <label className="min-w-0 flex-1"><span className="sr-only">{card.kind === 'epic' ? 'New card in this epic' : 'New sub-task'}</span>
          <input value={text} dir="auto" onChange={(e) => setText(e.target.value)} placeholder={card.kind === 'epic' ? 'Add a card to this epic' : 'Add a sub-task'} className={cx(INPUT, 'bidi')} />
        </label>
        <Button type="submit" icon={Plus} disabled={!text.trim()}>Add</Button>
      </form>
      {error && <p role="alert" className="text-note text-bad">{error}</p>}
    </section>
  );
}
