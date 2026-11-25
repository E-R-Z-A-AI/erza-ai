import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { GraphMapCard } from '../../../../contracts/graph-map.ts';
import { cx, When } from '../../shared/ui.tsx';

export interface CardProps { card: GraphMapCard; selected: boolean; related: boolean; dim: boolean; links: number; onSelect: () => void; onOpen: () => void; onFix: () => void; onRemove: () => void }

const links = (n: number) => `${n} ${n === 1 ? 'link' : 'links'}`;
const copies = (n: number) => `${n} ${n === 1 ? 'copy' : 'copies'}`;

export function MapCard({ card, selected, related, dim, links: linked, onSelect, onOpen, onFix, onRemove }: CardProps) {
  const parts = card.parts.map((p) => (p.copies ? `${p.name} + ${copies(p.copies)}` : p.name)).join(', ');
  const own = card.copies.length ? `+ ${copies(card.copies.length)}` : '';
  const stats: ReactNode[] = [];
  if (card.openCount > 0) stats.push(`${card.openCount} open`);
  if (linked > 0) stats.push(<span className={related || selected ? 'text-live' : undefined}>{links(linked)}</span>);
  stats.push(card.lastWorked ? <When at={card.lastWorked} /> : 'Not worked on yet');
  return (
    <article data-map-project className={cx('flex flex-col gap-2 rounded-panel border bg-bubble px-3.5 py-3 transition-opacity', selected ? 'border-live ring-1 ring-live' : related ? 'border-live/50' : 'border-rule', dim && 'opacity-40')}>
      <button type="button" aria-expanded={selected} aria-label={`${card.name}: ${selected ? 'hide' : 'show'} its frameworks, specs and decisions`} onClick={onSelect} className="rounded-box text-start">
        <span dir="auto" className="block break-words text-item font-semibold">{card.name}</span>
        {(parts || own) && <span dir="auto" className="mt-0.5 block break-words text-note text-muted">{[parts && `Parts: ${parts}`, own].filter(Boolean).join(' ')}</span>}
      </button>
      {card.stack.length > 0 && <ul aria-label="Stack" className="flex flex-wrap gap-1">{card.stack.map((s) => <li key={s} className="rounded-full bg-bubble-hi px-2 py-0.5 text-note">{s}</li>)}</ul>}
      {card.missing && <p className="text-note font-medium text-warn">Folder moved or deleted</p>}
      <div className="mt-auto flex items-center gap-2 text-note text-muted">
        <span className="min-w-0 flex-1">
          {stats.map((t, i) => <span key={i}>{i > 0 && ' · '}{t}</span>)}
        </span>
        {card.missing
          ? <><button type="button" onClick={onFix} aria-label={`Fix the folder of ${card.name}`} className="shrink-0 font-medium text-live hover:underline">Fix folder</button><button type="button" onClick={onRemove} aria-label={`Remove ${card.name} from ERZA`} className="shrink-0 font-medium text-live hover:underline">Remove</button></>
          : <button type="button" onClick={onOpen} aria-label={`Open ${card.name}`} className="inline-flex shrink-0 items-center gap-0.5 font-medium text-live hover:underline">Open<ArrowUpRight aria-hidden className="size-3.5 rtl:-scale-x-100" /></button>}
      </div>
    </article>
  );
}
