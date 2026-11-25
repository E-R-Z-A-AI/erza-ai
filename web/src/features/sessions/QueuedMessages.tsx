import { Clock, X } from 'lucide-react';
import { Bidi, Button } from '../../shared/ui.tsx';
import { HOLD_TEXT, type Queue } from './queue.ts';

// The live region stays mounted so the first queued message is announced too.
export function QueuedMessages({ queue, limit, canSendNow, sending, onEdit, onRemove, onSendNow, onDiscard }: {
  queue: Queue; limit: number; canSendNow: boolean; sending: boolean;
  onEdit: (index: number) => void; onRemove: (index: number) => void; onSendNow: () => void; onDiscard: () => void;
}) {
  const count = queue.items.length;
  const note = !count ? '' : queue.held ? (sending ? 'Sending…' : HOLD_TEXT[queue.held]) : `Queued — sends when this turn ends${count >= limit ? `. At most ${limit} can wait.` : ''}`;
  return (
    <div className={count ? 'space-y-1.5 border-b border-rule px-3 py-2' : undefined}>
      {count > 0 && (
        <ul aria-label="Queued messages" className="space-y-1">
          {queue.items.map((text, i) => (
            <li key={i} className="flex min-w-0 items-center gap-1 rounded-box bg-sunk ps-2.5 text-note">
              <Clock aria-hidden className="size-3.5 shrink-0 text-faint" />
              <button type="button" onClick={() => onEdit(i)} title="Put it back in the box to edit"
                className="min-w-0 flex-1 truncate rounded-cell py-1 text-start text-ink hover:text-live">
                <span className="sr-only">Edit queued message: </span><Bidi>{text}</Bidi>
              </button>
              <button type="button" onClick={() => onRemove(i)} aria-label={`Remove queued message ${i + 1}`} title="Remove"
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-box text-muted hover:bg-raised hover:text-ink">
                <X aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p aria-live="polite" className="min-w-0 flex-1 text-meta text-muted">{note}</p>
        {count > 0 && queue.held && (
          <span className="flex items-center gap-1.5">
            <Button onClick={onSendNow} disabled={!canSendNow} busy={sending} title={canSendNow ? undefined : 'Available when the turn has ended'}>Send now</Button>
            <Button tone="quiet" onClick={onDiscard}>Discard</Button>
          </span>
        )}
      </div>
    </div>
  );
}
