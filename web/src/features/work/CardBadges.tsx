import { Check, CheckSquare, Clock, GitBranch, ListChecks } from 'lucide-react';
import { KIT_CLOSED_STATES, type BoardCardRow, type CardPriority } from '../../../../contracts/board.ts';
import { Bidi, cx } from '../../shared/ui.tsx';
import { SampleBadge, useSampleProject } from '../sample/index.ts';
import { BigJobChip, RoundChip, type WorkLinks } from './nav/index.ts';

const PRIORITY: Record<CardPriority, { label: string; look: string } | null> = {
  none: null,
  low: { label: 'Low', look: 'bg-bubble-hi text-muted' },
  medium: { label: 'Medium', look: 'bg-bubble-hi text-ink' },
  high: { label: 'High', look: 'bg-warn-soft text-warn' },
  urgent: { label: 'Urgent', look: 'bg-bad-soft text-bad' },
};

export const PRIORITY_LABEL: Record<CardPriority, string> = { none: 'No priority', low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };

const CHIP = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium';

export function PriorityChip({ priority }: { priority: CardPriority }) {
  const p = PRIORITY[priority];
  return p ? <span className={cx(CHIP, p.look)}>{p.label}</span> : null;
}

// Labels, progress and what a card waits for: the same few marks on a tile, a list row and a table row.
export function CardBadges({ card, assignee, withPriority = true, waitsFor = [], links }: { card: BoardCardRow; assignee?: string | null; withPriority?: boolean; waitsFor?: string[]; links?: WorkLinks }) {
  const sample = useSampleProject();
  const job = links?.job(card);
  const round = links?.round(card);
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-caption text-muted">
      {sample && <SampleBadge />}
      {card.kind === 'epic' && <span className={cx(CHIP, 'bg-live-soft text-live')}>Big job</span>}
      {job && <BigJobChip projectId={links!.projectId} job={job} />}
      {round && <RoundChip projectId={links!.projectId} round={round} />}
      {withPriority && <PriorityChip priority={card.priority} />}
      {card.blocked && <span className={cx(CHIP, 'bg-bubble-hi text-muted')}><Clock aria-hidden className="size-3" />Waiting for {waitsFor.length ? waitsFor.join(', ') : 'another card'}</span>}
      {card.status !== 'done' && card.kitState && KIT_CLOSED_STATES.includes(card.kitState) && <span className={cx(CHIP, 'bg-warn-soft text-warn')}>Kit task {card.kitState}</span>}
      {card.status === 'todo' && !card.blocked && card.blockedBy.length > 0 && <span className={cx(CHIP, 'bg-ok-soft text-ok')}><Check aria-hidden className="size-3" />Ready</span>}
      {card.labels.map((l) => <Bidi key={l} className={cx(CHIP, 'bg-bubble-hi text-ink')}>{l}</Bidi>)}
      {card.criteriaTotal > 0 && <span className="inline-flex items-center gap-1" title="Acceptance criteria met"><CheckSquare aria-hidden className="size-3" />{card.criteriaDone}/{card.criteriaTotal}</span>}
      {card.subtasksTotal > 0 && <span className="inline-flex items-center gap-1" title="Sub-tasks done"><ListChecks aria-hidden className="size-3" />{card.subtasksDone}/{card.subtasksTotal}</span>}
      {card.links.branch && <span className="inline-flex items-center gap-1" title="Branch"><GitBranch aria-hidden className="size-3" /><Bidi>{card.links.branch}</Bidi></span>}
      {assignee && <Bidi>{assignee}</Bidi>}
    </div>
  );
}
