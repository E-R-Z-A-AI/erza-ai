import { Check } from 'lucide-react';
import type { BoardCard } from '../../../../contracts/board.ts';
import { useLiveRefresh } from '../../shared/live.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { epicPath, type EpicResponse } from './agileApi.ts';
import { workHref } from './nav/index.ts';
import { jobLine, jobStateWords, moneyLine } from './jobs/jobWords.ts';
import type { CardActions } from './useCardActions.ts';

// An epic's progress, worked out from its cards each time it is read; it is never complete until the person closes it.
export function EpicSection({ projectId, card, actions }: { projectId: string; card: BoardCard; actions: CardActions }) {
  const epic = useResource<EpicResponse>(epicPath(projectId, card.id));
  useLiveRefresh(['board-changed'], () => { void epic.reload(); });
  const r = epic.data?.rollup;
  if (!r) return epic.error ? <Notice tone="bad" title="Progress could not be read" onRetry={() => void epic.reload()}>{epic.error}</Notice> : null;
  const percent = r.cards.total ? Math.round((r.cards.byStatus.done / r.cards.total) * 100) : 0;
  return (
    <section aria-label="Big job progress" className="space-y-2">
      <h3 className="text-heading font-semibold">Progress</h3>
      <a href={workHref(projectId, 'jobs', card.id)} className="text-note text-muted hover:text-ink hover:underline">Open the big job page</a>
      {r.specTitle && <p className="text-note text-muted">Spec: {r.specTitle}</p>}
      <div role="progressbar" aria-label="Cards done" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-bubble-hi"><div className="h-full bg-ok" style={{ width: `${percent}%` }} /></div>
      <p className="text-body">{jobLine(r)}. <span className="text-muted">{jobStateWords(r)}.</span></p>
      <p className="text-note text-muted">Criteria met {r.criteria.met} of {r.criteria.total}. {moneyLine(r)}.</p>
      {card.status !== 'done' && (
        <Button tone={r.state === 'ready-to-close' ? 'primary' : 'default'} icon={Check} busy={actions.busy === card.id} onClick={() => void actions.done(card)}>Close big job</Button>
      )}
    </section>
  );
}
