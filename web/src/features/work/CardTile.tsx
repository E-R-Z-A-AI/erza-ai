import { Trash2 } from 'lucide-react';
import type { BoardCardRow } from '../../../../contracts/board.ts';
import { Bidi, cx } from '../../shared/ui.tsx';
import { CardActions } from './CardActions.tsx';
import { CardBadges } from './CardBadges.tsx';
import type { AgentChoice } from './agentChoices.ts';
import type { WorkLinks } from './nav/index.ts';
import type { CardActions as Actions } from './useCardActions.ts';

export interface TileContext {
  prefix: string; actions: Actions; picked: AgentChoice | null; choices: AgentChoice[]; assignee: (c: BoardCardRow) => string | null;
  said: (c: BoardCardRow) => string | null; waitsFor: (c: BoardCardRow) => string[]; links?: WorkLinks; open: (id: string) => void; openId: string | null; cursor: string | null; hint: string;
}

// One card on the board: its number, its title (which opens the panel), what its session did, and its buttons.
export function CardTile({ card, ctx, drag, keys, lifted, dragging }: {
  card: BoardCardRow; ctx: TileContext; drag: Record<string, unknown>; keys: (e: React.KeyboardEvent) => void; lifted: boolean; dragging: boolean;
}) {
  const said = ctx.said(card);
  return (
    <li {...drag} data-card={card.id} className={cx('space-y-2.5 surface rounded-panel p-4', ctx.openId === card.id && 'ring-2 ring-ink/50', lifted && 'outline-2 outline-live', dragging && 'opacity-50')}>
      <div className="flex items-start justify-between gap-2">
        <span className="font-mono text-meta text-faint">{ctx.prefix}-{card.number}</span>
        <button type="button" aria-label={`Remove ${ctx.prefix}-${card.number}`} onClick={() => void ctx.actions.remove(card)} className="rounded-cell p-0.5 text-faint hover:text-bad"><Trash2 aria-hidden className="size-3.5" /></button>
      </div>
      <button type="button" data-card-open={card.id} aria-describedby={ctx.hint} aria-pressed={lifted || undefined} onClick={() => ctx.open(card.id)} onKeyDown={keys} onKeyUp={(e) => { if (e.key === ' ') e.preventDefault(); }}
        className={cx('block w-full text-start text-body break-words hover:underline', card.status === 'done' ? 'text-muted line-through' : 'text-ink', ctx.cursor === card.id && 'underline')}>
        <Bidi>{card.title}</Bidi>
      </button>
      {said && <p className="text-meta text-muted">{said}</p>}
      <CardBadges card={card} assignee={ctx.assignee(card)} waitsFor={ctx.waitsFor(card)} links={ctx.links} />
      <CardActions compact card={card} actions={ctx.actions} picked={ctx.picked} choices={ctx.choices} />
    </li>
  );
}
