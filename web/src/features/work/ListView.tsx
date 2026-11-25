import type { BoardCardRow } from '../../../../contracts/board.ts';
import { Bidi, cx } from '../../shared/ui.tsx';
import { CardActions } from './CardActions.tsx';
import { CardBadges } from './CardBadges.tsx';
import type { TileContext } from './CardTile.tsx';
import { STATUS_WORDS } from './columns.ts';

// The same cards, one to a row, in the order the board is asked for.
export function ListView({ cards, ctx }: { cards: BoardCardRow[]; ctx: TileContext }) {
  if (!cards.length) return <p className="px-1 py-2 text-note text-faint">No card matches.</p>;
  return (
    <ul aria-label="Cards" className="divide-y divide-rule surface rounded-panel">
      {cards.map((card) => (
        <li key={card.id} data-card={card.id} className={cx('flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3', ctx.openId === card.id && 'bg-bubble-hi')}>
          <span className="w-16 shrink-0 font-mono text-meta text-faint">{ctx.prefix}-{card.number}</span>
          <div className="min-w-0 flex-[1_1_10rem] space-y-1.5">
            <button type="button" data-card-open={card.id} onClick={() => ctx.open(card.id)} className={cx('block text-start text-body break-words hover:underline', card.status === 'done' ? 'text-muted line-through' : 'text-ink')}><Bidi>{card.title}</Bidi></button>
            <CardBadges card={card} assignee={ctx.assignee(card)} waitsFor={ctx.waitsFor(card)} links={ctx.links} />
            {ctx.said(card) && <p className="text-meta text-muted">{ctx.said(card)}</p>}
          </div>
          <span className="rounded-full bg-bubble-hi px-2.5 py-0.5 text-caption font-medium text-muted">{STATUS_WORDS[card.status]}</span>
          <CardActions card={card} actions={ctx.actions} picked={ctx.picked} choices={ctx.choices} />
        </li>
      ))}
    </ul>
  );
}
