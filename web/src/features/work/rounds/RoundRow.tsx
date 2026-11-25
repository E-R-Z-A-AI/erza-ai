import type { BoardCardRow } from '../../../../../contracts/board.ts';
import type { Iteration } from '../../../../../contracts/iterations.ts';
import type { IterationReview } from '../../../../../contracts/rituals.ts';
import { SplitBar, splitOf, type Split } from '../../../shared/charts/index.ts';
import { Bidi, cx } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { workHref } from '../nav/index.ts';
import { reviewPath } from '../ritualsApi.ts';
import { resultLine, ROUND_STATE, roundDates } from './roundWords.ts';
import { plural } from '../estimateWords.ts';

export function RoundRow({ projectId, round, cards }: { projectId: string; round: Iteration; cards: BoardCardRow[] }) {
  const finished = round.state === 'closed';
  const review = useResource<IterationReview>(finished || round.state === 'ended' ? reviewPath(projectId, round.id) : null).data;
  const split: Split = finished && review
    ? { approved: review.approved, waiting: 0, working: 0, rest: Math.max(0, review.committed - review.approved) }
    : splitOf(round.cardIds.flatMap((id) => cards.find((c) => c.id === id)?.status ?? []));
  const href = round.state === 'planned' ? workHref(projectId, 'plan') : workHref(projectId, 'rounds', round.id);
  const words = review ? resultLine(review) : `${plural(round.cardIds.length, 'card')} in this round`;
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <a href={href} className="min-w-0 text-body font-medium break-words text-ink hover:underline"><Bidi>{round.name}</Bidi></a>
        <span className="text-note text-muted">{roundDates(round)}</span>
        <span className={cx('ms-auto rounded-full px-2.5 py-0.5 text-caption font-medium', round.state === 'active' ? 'bg-ok-soft text-ok' : round.state === 'ended' ? 'bg-warn-soft text-warn' : 'bg-bubble-hi text-muted')}>{ROUND_STATE[round.state]}</span>
      </div>
      <SplitBar split={split} label={round.name} />
      <p className="text-note text-muted">{words}</p>
    </li>
  );
}
