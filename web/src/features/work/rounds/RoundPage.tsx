import type { ProjectListItem } from '../../../../../contracts/api.ts';
import type { IterationPlan } from '../../../../../contracts/iterations.ts';
import type { IterationReview } from '../../../../../contracts/rituals.ts';
import { splitOf } from '../../../shared/charts/index.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { Bidi, Button, Notice, Skeleton, cx } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { planPath } from '../iterationsApi.ts';
import { useCardCosts, useWorkLinks, WorkPage, workHref } from '../nav/index.ts';
import { prefixOf } from '../prefix.ts';
import { reviewPath } from '../ritualsApi.ts';
import { useWorkCards } from '../useWorkCards.ts';
import { RoundCards } from './RoundCards.tsx';
import { RoundChanges } from './RoundChanges.tsx';
import { RoundLimits } from './RoundLimits.tsx';
import { RoundProgress } from './RoundProgress.tsx';
import { RoundReport } from './RoundReport.tsx';
import { ROUND_STATE, roundDates } from './roundWords.ts';
import { plural } from '../estimateWords.ts';
import { useRounds } from './useRounds.ts';

export function RoundPage({ project, id }: { project: ProjectListItem; id: string }) {
  const rounds = useRounds(project.id);
  const board = useWorkCards(project.id);
  const costs = useCardCosts(project.id);
  const links = useWorkLinks(project.id);
  const round = rounds.items.find((r) => r.id === id) ?? null;
  const plan = useResource<IterationPlan>(round ? planPath(project.id, id) : null);
  const review = useResource<IterationReview>(round && round.state !== 'planned' ? reviewPath(project.id, id) : null);
  useLiveRefresh(['board-changed'], () => { void review.reload(); void plan.reload(); });
  const prefix = prefixOf(project.name);
  const back = { href: workHref(project.id, 'rounds'), label: 'Rounds' };
  if (!round) return <WorkPage projectId={project.id} page="rounds" title="Round" back={back}>{rounds.loaded ? <Notice tone="warn" title="No such round">It may have been removed. Rounds lists the ones this project has.</Notice> : <Skeleton rows={3} />}</WorkPage>;
  const mine = round.cardIds.flatMap((c) => board.cards.find((x) => x.id === c) ?? []);
  const split = splitOf(mine.map((c) => c.status));
  const changes = plan.data?.iteration.id === id ? plan.data.changes : [];
  const added = changes.filter((c) => c.kind === 'added').length;
  const chip = <span className={cx('rounded-full px-2.5 py-0.5 text-caption font-medium', round.state === 'active' ? 'bg-ok-soft text-ok' : round.state === 'ended' ? 'bg-warn-soft text-warn' : 'bg-bubble-hi text-muted')}>{ROUND_STATE[round.state]}</span>;
  return (
    <WorkPage projectId={project.id} page="rounds" back={back} title={<Bidi>{round.name}</Bidi>}
      sub={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">{chip}<span>{roundDates(round)}</span>{round.goal && <span>Goal: <Bidi>{round.goal}</Bidi></span>}</span>}
      action={(round.state === 'ended' || round.state === 'active') && <Button tone={round.state === 'ended' ? 'primary' : 'default'} onClick={() => { window.location.hash = workHref(project.id, 'rounds', id, 'finish'); }}>{round.state === 'ended' ? 'Finish round' : 'Finish early'}</Button>}>
      {round.state === 'ended' && <Notice tone="warn" title="This round has ended">{plural(mine.length - split.approved, 'card is', 'cards are')} not done. Nothing moved by itself: finish the round when you have looked at it.</Notice>}
      {round.state === 'planned' && (
        <div className="space-y-2"><p className="text-body text-muted">{mine.length === 0 ? 'No cards in this round yet.' : `${plural(mine.length, 'card')} planned. Starts when you press Start this round.`}</p>
          <a href={workHref(project.id, 'plan')} className="text-note text-ink underline">{mine.length === 0 ? 'Choose cards' : 'Open the plan'}</a></div>
      )}
      {round.state !== 'planned' && (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-6">
            <section aria-label="Progress"><RoundProgress projectId={project.id} roundId={id} added={added} /></section>
            {round.state !== 'closed' && <RoundCards projectId={project.id} prefix={prefix} cards={mine} costs={costs} links={links} />}
            {(round.state === 'closed' || round.state === 'ended') && <RoundReport projectId={project.id} prefix={prefix} round={round} cards={board.cards} links={links} />}
            <RoundChanges projectId={project.id} prefix={prefix} changes={changes} cards={board.cards} />
          </div>
          <div className="space-y-4">
            {review.data && <RoundLimits review={review.data} />}
            <a href={workHref(project.id, 'reports')} className="block text-note text-muted hover:text-ink hover:underline">Compare with other rounds</a>
          </div>
        </div>
      )}
    </WorkPage>
  );
}
