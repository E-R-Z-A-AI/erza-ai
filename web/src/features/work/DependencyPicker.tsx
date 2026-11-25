import { X } from 'lucide-react';
import type { BoardCard, BoardCardRow } from '../../../../contracts/board.ts';
import { Bidi, Button, Filter } from '../../shared/ui.tsx';
import { STATUS_WORDS } from './columns.ts';
import type { CardEdit } from './useCardEdit.ts';

// The cards this one waits for: it cannot be started while any of them is not done.
export function DependencyPicker({ card, blockers, others, prefix, edit }: { card: BoardCard; blockers: BoardCardRow[]; others: BoardCardRow[]; prefix: string; edit: CardEdit }) {
  const taken = new Set([card.id, ...card.blockedBy]);
  const choices = others.filter((o) => !taken.has(o.id) && o.parentId !== card.id).map((o) => ({ value: o.id, label: `${prefix}-${o.number} ${o.title}` }));
  return (
    <section aria-label="Waits for" className="space-y-2">
      <h3 className="text-heading font-semibold">Waits for</h3>
      {blockers.length === 0 ? <p className="text-note text-faint">No other card has to finish first.</p> : (
        <ul className="space-y-1.5">
          {blockers.map((b) => (
            <li key={b.id} className="flex items-center gap-2 text-body">
              <span className="font-mono text-meta text-faint">{prefix}-{b.number}</span>
              <Bidi className="min-w-0 flex-1 break-words">{b.title}</Bidi>
              <span className="text-caption text-muted">{STATUS_WORDS[b.status]}</span>
              <Button tone="quiet" icon={X} aria-label={`Stop waiting for ${prefix}-${b.number}`} onClick={() => void edit.save({ blockedBy: card.blockedBy.filter((id) => id !== b.id) })} />
            </li>
          ))}
        </ul>
      )}
      {blockers.filter((b) => b.status === 'in_review').map((b) => <p key={b.id} className="text-note text-muted">{prefix}-{b.number} is in review: mark it done to release this.</p>)}
      {choices.length > 0 && <Filter label="Add a card to wait for" value="" all="Choose a card" onChange={(id) => { if (id) void edit.save({ blockedBy: [...card.blockedBy, id] }); }} options={choices} className="max-w-full" />}
    </section>
  );
}
