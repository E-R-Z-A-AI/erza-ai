import type { BoardCardRow } from '../../../../contracts/board.ts';
import { cx } from '../../shared/ui.tsx';
import { CardTile, type TileContext } from './CardTile.tsx';
import { COLUMNS } from './columns.ts';
import { useDragOrder, type DragColumn } from './useDragOrder.ts';

// The five columns of the board; To do holds backlog and todo. Cards move by mouse or by keyboard.
export function BoardColumns({ cards, ctx, onMove }: { cards: BoardCardRow[]; ctx: TileContext; onMove: (card: BoardCardRow, status: BoardCardRow['status'], beforeId?: string) => Promise<unknown> }) {
  const columns: DragColumn[] = COLUMNS.map((def) => ({ def, cards: cards.filter((c) => def.holds.includes(c.status)) }));
  const drag = useDragOrder({ columns, label: (c) => `${ctx.prefix}-${c.number}`, onMove });
  return (
    <>
      <p id={ctx.hint} className="sr-only">Enter opens the card. Space lifts it, the arrow keys choose a place, Space drops it.</p>
      <p role="status" aria-live="polite" className={cx('text-note text-muted', !drag.message && 'sr-only')}>{drag.message}</p>
      <div className="grid grid-cols-1 gap-4 md:auto-cols-[minmax(13rem,1fr)] md:grid-flow-col md:grid-cols-none md:overflow-x-auto md:pb-2">
        {columns.map(({ def, cards: shown }, col) => (
          <section key={def.id} aria-label={def.title} className={cx('min-w-0 space-y-2', !shown.length && def.id !== 'todo' && 'hidden md:block')}>
            <h2 className="flex items-baseline gap-2 px-1 text-heading font-semibold">{def.title}<span className="text-body font-normal text-faint">{shown.length}</span></h2>
            <ul className="min-h-24 space-y-2" {...drag.column(col)}>
              {shown.map((card) => <CardTile key={card.id} card={card} ctx={ctx} drag={drag.tile(card, col)} keys={drag.keys(card)} lifted={drag.lifted === card.id} dragging={drag.dragging === card.id} />)}
              {!shown.length && <li className="px-1 py-2 text-note text-faint">{def.id === 'todo' ? 'Add what needs doing above.' : 'Nothing here.'}</li>}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
