import type { ReviewQueue } from '../../../../../contracts/agile.ts';
import type { ProjectListItem } from '../../../../../contracts/api.ts';
import type { Digest } from '../../../../../contracts/rituals.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { Bidi, Button, Skeleton } from '../../../shared/ui.tsx';
import { useResource } from '../../../shared/useResource.ts';
import { queuePath } from '../agileApi.ts';
import { CardLink, WorkPage, workHref } from '../nav/index.ts';
import { prefixOf } from '../prefix.ts';
import { endsWords, useRounds } from '../rounds/index.ts';
import { digestPath } from '../ritualsApi.ts';
import { useWorkCards } from '../useWorkCards.ts';
import { DailySummaryCard } from './DailySummaryCard.tsx';
import { DigestSection } from './DigestSection.tsx';
import { sinceWords, waitedWords } from './todayWords.ts';

export function TodayPage({ project }: { project: ProjectListItem }) {
  const digest = useResource<Digest>(digestPath(project.id));
  const queue = useResource<ReviewQueue>(queuePath(project.id));
  const board = useWorkCards(project.id);
  const rounds = useRounds(project.id);
  useLiveRefresh(['board-changed'], () => { void digest.reload(); void queue.reload(); });
  const prefix = prefixOf(project.name);
  const waiting = (queue.data?.items ?? []).flatMap((i) => { const card = board.cards.find((c) => c.id === i.cardId); return card ? [{ item: i, card }] : []; });
  const working = board.cards.filter((c) => c.status === 'in_progress');
  const sections = (digest.data?.sections ?? []).filter((s) => s.title !== 'Waits on you');
  const quiet = !!digest.data && !!queue.data && waiting.length === 0 && working.length === 0 && sections.length === 0;
  const oldest = waiting[0]?.card.id;
  const round = rounds.running;
  return (
    <WorkPage projectId={project.id} page="today" title="Today" sub={digest.data ? sinceWords(digest.data.since) : 'What changed, and what waits for you.'}
      action={oldest && <Button tone="primary" onClick={() => { window.location.hash = workHref(project.id, 'card', oldest); }}>Review {waiting.length} {waiting.length === 1 ? 'card' : 'cards'}</Button>}>
      {(!digest.data || !queue.data) && <Skeleton rows={3} shape="rows" />}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          {quiet && <p className="text-body text-muted">Nothing new since yesterday, and nothing waits for you. <a href={workHref(project.id)} className="text-ink underline">Open the board</a></p>}
          {round && <p className="text-body"><a href={workHref(project.id, 'rounds', round.id)} className="font-medium text-ink hover:underline"><Bidi>{round.name}</Bidi></a> <span className="text-muted">{round.state === 'ended' ? 'has ended. ' : `${endsWords(round.endsAt)}. `}</span>{round.state === 'ended' && <a href={workHref(project.id, 'rounds', round.id, 'finish')} className="text-ink underline">Finish round</a>}</p>}
          {waiting.length > 0 && (
            <section aria-label="Waiting for you" className="space-y-1">
              <h2 className="text-body font-semibold">Waiting for you <span className="font-normal text-faint">{waiting.length}</span></h2>
              <ul className="divide-y divide-rule surface rounded-panel">
                {waiting.map(({ item, card }) => (
                  <li key={card.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-body">
                    <CardLink projectId={project.id} prefix={prefix} card={card} />
                    <span className={`ms-auto text-note ${item.stale ? 'font-medium text-warn' : 'text-muted'}`}>{waitedWords(item.ageMs, item.stale)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {sections.filter((s) => s.title === 'Agents did').map((s) => <DigestSection key={s.title} projectId={project.id} section={s} />)}
          {working.length > 0 && (
            <section aria-label="Working now" className="space-y-1">
              <h2 className="text-body font-semibold">Working now <span className="font-normal text-faint">{working.length}</span></h2>
              <ul className="divide-y divide-rule surface rounded-panel">{working.map((c) => <li key={c.id} className="px-4 py-2.5 text-body"><CardLink projectId={project.id} prefix={prefix} card={c} /></li>)}</ul>
            </section>
          )}
          {sections.filter((s) => s.title !== 'Agents did').map((s) => <DigestSection key={s.title} projectId={project.id} section={s} />)}
        </div>
        <DailySummaryCard projectId={project.id} rounds={rounds.on} />
      </div>
    </WorkPage>
  );
}
