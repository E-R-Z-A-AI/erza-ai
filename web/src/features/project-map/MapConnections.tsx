import type { GraphMapCard, GraphMapLink } from '../../../../contracts/graph-map.ts';
import { viaText } from './model.ts';

export function MapConnections({ links, cards, onSelect }: { links: GraphMapLink[]; cards: Map<string, GraphMapCard>; onSelect: (id: string) => void }) {
  return (
    <section aria-label="Connections between projects" className="space-y-1.5">
      <h2 className="text-item font-semibold">Connections</h2>
      {links.length === 0
        ? <p className="text-body text-muted">No project is linked to another by several shared services or settings names. Projects of the same stack are grouped above.</p>
        : (
          <ul className="divide-y divide-rule rounded-panel surface">
            {links.map((l) => (
              <li key={`${l.a}|${l.b}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-3.5 py-2.5 text-body">
                <button type="button" onClick={() => onSelect(l.a)} className="font-medium text-live hover:underline">{cards.get(l.a)?.name}</button>
                <span className="text-muted">and</span>
                <button type="button" onClick={() => onSelect(l.b)} className="font-medium text-live hover:underline">{cards.get(l.b)?.name}</button>
                <span className="text-note text-muted">share {viaText(l.via)}</span>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}
