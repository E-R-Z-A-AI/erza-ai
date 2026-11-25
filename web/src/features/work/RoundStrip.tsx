import type { Iteration } from '../../../../contracts/iterations.ts';
import { SplitBar, splitOf } from '../../shared/charts/index.ts';
import { Bidi } from '../../shared/ui.tsx';
import { workHref } from './nav/index.ts';
import { endsWords } from './rounds/roundWords.ts';
import { plural } from './estimateWords.ts';
import { useWorkCards } from './useWorkCards.ts';

export function RoundStrip({ projectId, round }: { projectId: string; round: Iteration }) {
  const mine = useWorkCards(projectId).cards.filter((c) => round.cardIds.includes(c.id));
  const split = splitOf(mine.map((c) => c.status));
  const ended = round.state === 'ended';
  const notDone = mine.length - split.approved;
  return (
    <section aria-label="Round" className="space-y-2 rounded-panel border border-rule px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-body">
        <a href={workHref(projectId, 'rounds', round.id)} className="font-semibold text-ink hover:underline"><Bidi>{round.name}</Bidi></a>
        <span className="text-muted">{ended ? `ended, ${plural(notDone, 'card')} not done` : endsWords(round.endsAt)}</span>
        <span className="ms-auto flex gap-3 text-note">
          {ended && <a href={workHref(projectId, 'rounds', round.id, 'finish')} className="font-medium text-ink hover:underline">Finish round</a>}
          <a href={workHref(projectId, 'rounds', round.id)} className="text-muted hover:text-ink hover:underline">Open round</a>
        </span>
      </div>
      <SplitBar split={split} />
      <p className="text-note text-muted">{split.approved} of {mine.length} approved{split.waiting ? `, ${split.waiting} waiting for you` : ''}</p>
    </section>
  );
}
