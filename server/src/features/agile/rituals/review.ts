import type { CardReviewFlag } from '../../../../../contracts/board.ts';
import type { Iteration, IterationChange } from '../../../../../contracts/iterations.ts';
import type { IterationReview } from '../../../../../contracts/rituals.ts';
import { resultHash } from '../../schedules/index.ts';
import { approvedIn, velocityOf, type Worked } from '../estimate/velocity.ts';

export interface ReviewFacts {
  iteration: Iteration; changes: IterationChange[];
  worked: Worked[];
  flags: ReadonlyMap<string, CardReviewFlag[]>;
  overrides: number; worstMax: number;
}

const inWindow = (iso: string, from: number, to: number) => { const t = Date.parse(iso); return t >= from && t <= to; };

// The same window and the same counting as the project's velocity, so the two never disagree.
export function buildReview({ iteration: it, changes, worked, flags, overrides, worstMax }: ReviewFacts): IterationReview {
  const from = Date.parse(it.committedAt ?? it.startsAt);
  const to = Date.parse(it.endsAt);
  const v = velocityOf(worked, from, to);
  const approved = approvedIn(worked, from, to);
  const runs = worked.flatMap((w) => w.rec.runs).filter((r) => inWindow(r.startedAt, from, to));
  const flagged = worked
    .filter((w) => (w.rec.card.status === 'in_review' || approved.includes(w)) && (flags.get(w.rec.card.id)?.length ?? 0) > 0)
    .map((w) => ({ cardId: w.rec.card.id, flags: flags.get(w.rec.card.id)! }));
  const worst = approved
    .flatMap((w) => (w.actual.accuracy.usdRatio === null ? [] : [{ cardId: w.rec.card.id, ratio: w.actual.accuracy.usdRatio }]))
    .sort((a, b) => Math.abs(b.ratio - 1) - Math.abs(a.ratio - 1) || a.cardId.localeCompare(b.cardId))
    .slice(0, worstMax);
  const body = {
    iterationId: it.id, goal: it.goal,
    committed: it.committedCardIds.length, approved: v.cardsApproved, carried: worked.filter((w) => w.rec.card.status !== 'done').length,
    added: changes.filter((c) => c.kind === 'added').length, removed: changes.filter((c) => c.kind === 'removed').length,
    usd: { spent: runs.reduce((n, r) => n + (r.costUsd ?? 0), 0), capacity: it.capacity.usd, unknownRuns: runs.filter((r) => r.costUsd === null).length },
    reviews: { done: v.reviewsDone, capacity: it.capacity.reviews, medianWaitMinutes: v.medianReviewWaitMinutes, overrides },
    flagged, estimate: { medianAccuracy: v.medianAccuracy, worst },
  };
  return { ...body, hash: resultHash(JSON.stringify(body)) };
}
