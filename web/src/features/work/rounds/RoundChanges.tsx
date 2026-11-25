import type { BoardCardRow } from '../../../../../contracts/board.ts';
import type { IterationChange } from '../../../../../contracts/iterations.ts';
import { CardLink } from '../nav/index.ts';
import { when } from './roundWords.ts';

export function RoundChanges({ projectId, prefix, changes, cards }: { projectId: string; prefix: string; changes: IterationChange[]; cards: BoardCardRow[] }) {
  if (changes.length === 0) return null;
  return (
    <section aria-label="Changes since the start" className="space-y-1">
      <h2 className="text-body font-semibold">Changes since the start</h2>
      <ul className="list-disc ps-5 text-note text-muted">
        {changes.map((c, i) => {
          const card = cards.find((x) => x.id === c.cardId);
          return <li key={i}>{c.kind === 'added' ? 'Added' : 'Removed'} {card ? <CardLink projectId={projectId} prefix={prefix} card={card} /> : 'a card'}, {when(c.at)}</li>;
        })}
      </ul>
    </section>
  );
}
