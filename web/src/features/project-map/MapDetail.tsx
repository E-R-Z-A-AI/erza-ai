import { ArrowUpRight, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { GraphMapCard, GraphMapLink, GraphMapNode } from '../../../../contracts/graph-map.ts';
import { Button } from '../../shared/ui.tsx';
import { DETAIL_ORDER, LOOK, viaText } from './model.ts';

export interface DetailProps {
  card: GraphMapCard;
  nodes: GraphMapNode[] | null;
  links: { other: GraphMapCard; link: GraphMapLink }[];
  onClose: () => void;
  onOpen: () => void;
  onSelect: (id: string) => void;
}

export function MapDetail({ card, nodes, links, onClose, onOpen, onSelect }: DetailProps) {
  const labelsOf = (kind: string) => [...new Set((nodes ?? []).filter((n) => n.kind === kind).map((n) => n.label))].sort((a, b) => a.localeCompare(b));
  return (
    <section aria-label={`${card.name} in detail`} className="space-y-4 rounded-panel surface p-4">
      <div className="flex items-start gap-2">
        <h2 dir="auto" className="min-w-0 flex-1 break-words text-item font-semibold">{card.name}</h2>
        <Button tone="quiet" icon={ArrowUpRight} onClick={onOpen}>Open</Button>
        <Button tone="quiet" icon={X} aria-label="Close the detail" onClick={onClose} />
      </div>
      {links.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="text-note font-semibold text-muted">Linked projects</h3>
          <ul className="space-y-1.5">
            {links.map(({ other, link }) => (
              <li key={other.id} className="text-note">
                <button type="button" onClick={() => onSelect(other.id)} className="font-medium text-live hover:underline">{other.name}</button>
                <span className="text-muted"> shares {viaText(link.via)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(card.parts.length > 0 || card.copies.length > 0) && (
        <div className="space-y-1.5 text-note">
          {card.parts.length > 0 && <p><span className="font-semibold text-muted">Parts</span> {card.parts.map((p) => p.name).join(', ')}</p>}
          {card.copies.length > 0 && <p><span className="font-semibold text-muted">Copies</span> {card.copies.map((c) => c.name).join(', ')}</p>}
        </div>
      )}
      {!nodes && <div className="h-16 animate-pulse rounded-box bg-sunk" role="status" aria-label="Loading the detail" />}
      {nodes && DETAIL_ORDER.map((kind) => {
        const labels = labelsOf(kind);
        const look = LOOK[kind]!;
        if (!labels.length) return null;
        const Icon = look.icon;
        return (
          <div key={kind} className="space-y-1.5">
            <h3 className="text-note font-semibold text-muted">{look.plural}</h3>
            <ul className="flex flex-wrap gap-1.5">
              {labels.map((l) => (
                <li key={l} style={{ '--cat': look.tint } as CSSProperties} className="inline-flex max-w-full items-center gap-1.5 rounded-box border border-rule bg-paper py-0.5 pe-2 ps-1 text-note">
                  <span className="cat-chip grid size-5 place-items-center rounded-[5px]"><Icon aria-hidden className="size-3" /></span>
                  <span dir="auto" className="break-words">{l}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {nodes && nodes.length === 0 && <p className="text-note text-muted">Nothing found in this project yet.</p>}
    </section>
  );
}
