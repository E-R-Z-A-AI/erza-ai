import type { ReviewQueue } from '../../../../contracts/agile.ts';
import type { BoardCardRow } from '../../../../contracts/board.ts';
import { Bidi, cx } from '../../shared/ui.tsx';

const MINUTE = 60_000;
export function ageWords(ms: number): string {
  if (ms < MINUTE) return 'under a minute';
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

// How many cards wait for the person, against the limit; at the limit it says what to review first.
export function ReviewMeter({ queue, rows, prefix, open }: { queue: ReviewQueue | null; rows: BoardCardRow[]; prefix: string; open: (id: string) => void }) {
  if (!queue) return null;
  const full = queue.limit > 0 && queue.count >= queue.limit;
  const oldest = queue.items.slice(0, 3).map((i) => ({ item: i, card: rows.find((r) => r.id === i.cardId) })).filter((x) => x.card);
  const money = queue.inFlightLimitUsd === null ? null : queue.inFlightUsd === null ? 'spend unknown' : `$${queue.inFlightUsd.toFixed(2)} of $${queue.inFlightLimitUsd.toFixed(2)} in flight`;
  return (
    <section aria-label="Waiting for you" data-review-full={full || undefined} className={cx('space-y-1 rounded-panel border px-4 py-3', full ? 'border-warn bg-warn-soft' : 'border-rule')}>
      <p className="flex flex-wrap items-baseline gap-x-3 text-body">
        <strong className="font-semibold">{queue.limit > 0 ? `Review ${queue.count} of ${queue.limit}` : `Review ${queue.count}`}</strong>
        {queue.oldestMs !== null && <span className="text-muted">oldest waiting {ageWords(queue.oldestMs)}{queue.items[0]?.stale ? ', stale' : ''}</span>}
        {money && <span className="text-muted">{money}</span>}
      </p>
      {full && <p className="text-note font-medium text-warn">Review queue full. Review something before starting more.</p>}
      {full && oldest.length > 0 && (
        <p className="flex flex-wrap items-baseline gap-x-2 text-note text-muted">Review first:
          {oldest.map(({ card }) => <button key={card!.id} type="button" onClick={() => open(card!.id)} className="text-start text-ink hover:underline"><span className="font-mono text-meta text-faint">{prefix}-{card!.number}</span> <Bidi>{card!.title}</Bidi></button>)}
        </p>
      )}
    </section>
  );
}
