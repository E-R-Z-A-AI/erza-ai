import { ArrowDown } from 'lucide-react';
import type { BoardCardRow, CardSort } from '../../../../contracts/board.ts';
import { Bidi, cx, When } from '../../shared/ui.tsx';
import { PRIORITY_LABEL } from './CardBadges.tsx';
import type { TileContext } from './CardTile.tsx';
import { STATUS_WORDS } from './columns.ts';

const HEADS: { label: string; sort?: CardSort }[] = [
  { label: 'Card', sort: 'number' }, { label: 'Title' }, { label: 'Status', sort: 'position' }, { label: 'Priority', sort: 'priority' },
  { label: 'Assignee' }, { label: 'Labels' }, { label: 'Progress' }, { label: 'Updated', sort: 'updated' },
];

// The same cards as a table; a heading that sorts says which way the rows now run.
export function TableView({ cards, ctx, sort, onSort }: { cards: BoardCardRow[]; ctx: TileContext; sort: CardSort; onSort: (s: CardSort) => void }) {
  return (
    <div className="overflow-x-auto surface rounded-panel">
      <table aria-label="Cards" className="w-full min-w-[44rem] border-collapse text-start text-body">
        <thead>
          <tr className="border-b border-rule text-label text-faint">
            {HEADS.map((h) => (
              <th key={h.label} scope="col" aria-sort={h.sort && h.sort === sort ? 'ascending' : undefined} className="px-3 py-2 text-start font-medium">
                {h.sort ? <button type="button" onClick={() => onSort(h.sort!)} className="inline-flex items-center gap-1 hover:text-ink">{h.label}{h.sort === sort && <ArrowDown aria-hidden className="size-3" />}</button> : h.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {cards.map((card) => (
            <tr key={card.id} data-card={card.id} className={cx(ctx.openId === card.id && 'bg-bubble-hi')}>
              <td className="px-3 py-2 font-mono text-meta text-faint">{ctx.prefix}-{card.number}</td>
              <td className="min-w-48 max-w-xs px-3 py-2"><button type="button" data-card-open={card.id} onClick={() => ctx.open(card.id)} className={cx('block text-start break-words hover:underline', card.status === 'done' ? 'text-muted line-through' : 'text-ink')}><Bidi>{card.title}</Bidi></button></td>
              <td className="px-3 py-2 text-muted">{STATUS_WORDS[card.status]}</td>
              <td className="px-3 py-2 text-muted">{card.priority === 'none' ? '' : PRIORITY_LABEL[card.priority]}</td>
              <td className="px-3 py-2 text-muted"><Bidi>{ctx.assignee(card) ?? ''}</Bidi></td>
              <td className="px-3 py-2 text-muted"><Bidi>{card.labels.join(', ')}</Bidi></td>
              <td className="px-3 py-2 text-muted">{[card.criteriaTotal ? `${card.criteriaDone}/${card.criteriaTotal} criteria` : '', card.subtasksTotal ? `${card.subtasksDone}/${card.subtasksTotal} sub-tasks` : ''].filter(Boolean).join(' · ')}</td>
              <td className="px-3 py-2 text-muted"><When at={card.updatedAt} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!cards.length && <p className="px-3 py-2 text-note text-faint">No card matches.</p>}
    </div>
  );
}
