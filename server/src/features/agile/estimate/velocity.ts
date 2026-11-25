import type { CardActual, Velocity } from '../../../../../contracts/estimate.ts';
import type { WorkRecord } from '../../board/index.ts';
import { median } from '../median.ts';

export interface Worked { rec: WorkRecord; actual: CardActual }

const within = (at: string | null, from: number, to: number) => { const t = at ? Date.parse(at) : NaN; return t >= from && t <= to; };

// What a person approved in the window: a card the agent finished and nobody approved is not counted.
export const approvedIn = (worked: readonly Worked[], from: number, to: number): Worked[] => worked.filter((w) => w.rec.card.status === 'done' && within(w.rec.card.doneAt, from, to));

export function velocityOf(worked: readonly Worked[], from: number, to: number): Velocity {
  const approved = approvedIn(worked, from, to);
  const finite = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
  return {
    from: new Date(from).toISOString(), to: new Date(to).toISOString(),
    cardsApproved: approved.length,
    usdApproved: approved.reduce((n, w) => n + w.actual.usd, 0),
    unknownRuns: approved.reduce((n, w) => n + w.actual.unknownRuns, 0),
    reviewsDone: worked.reduce((n, w) => n + w.rec.moves.filter((m) => m.from === 'in_review' && within(m.at, from, to)).length, 0),
    medianCycleMinutes: median(finite(approved.map((w) => w.actual.cycleMinutes))),
    medianReviewWaitMinutes: median(approved.map((w) => w.actual.reviewWaitMinutes)),
    medianAccuracy: median(finite(approved.map((w) => w.actual.accuracy.usdRatio))),
  };
}
