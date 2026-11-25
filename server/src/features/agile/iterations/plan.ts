import type { CardEstimate } from '../../../../../contracts/estimate.ts';
import type { IterationPlan, IterationVerdict } from '../../../../../contracts/iterations.ts';
import { median } from '../median.ts';
import { DAY_MS } from '../../../shared/time.ts';
import type { WorkRecord } from '../../board/index.ts';

const CENTS = 100;
const unitRound = (n: number) => Math.round(n * CENTS) / CENTS;

// A card with no estimate counts as one review and adds nothing to the dollars; it is named in `unestimated`.
export function loadOf(cardIds: readonly string[], estimates: ReadonlyMap<string, CardEstimate>): IterationPlan['load'] {
  const known = cardIds.flatMap((id) => { const e = estimates.get(id); return e ? [e] : []; });
  return {
    cards: cardIds.length,
    estimatedReviews: known.reduce((n, e) => n + e.reviewRounds, 0) + (cardIds.length - known.length),
    estimatedUsd: known.length ? unitRound(known.reduce((n, e) => n + e.usd, 0)) : null,
    unestimated: cardIds.length - known.length,
  };
}

export function verdictOf(load: IterationPlan['load'], capacity: { reviews: number; usd: number | null }): IterationVerdict {
  const reviews = capacity.reviews > 0 && load.estimatedReviews > capacity.reviews;
  const usd = capacity.usd !== null && load.estimatedUsd !== null && load.estimatedUsd > capacity.usd;
  return reviews && usd ? 'over-both' : reviews ? 'over-reviews' : usd ? 'over-usd' : 'within';
}

// Median approvals and dollars per day over the days there is history for, times the window. Advice only.
export function suggestCapacity(records: readonly WorkRecord[], windowDays: number, now: number, lookbackDays: number, minDays = 1): IterationPlan['suggested'] {
  const done = records.filter((r) => r.card.status === 'done' && r.card.doneAt && now - Date.parse(r.card.doneAt) <= lookbackDays * DAY_MS && Date.parse(r.card.doneAt) <= now);
  if (!done.length) return { reviews: 0, usd: null, basis: 'No history yet: nothing has been approved in the last ' + lookbackDays + ' days.' };
  const first = Math.min(...done.map((r) => Date.parse(r.card.doneAt!)));
  const days = Math.max(1, Math.min(lookbackDays, Math.ceil((now - first) / DAY_MS)));
  if (days < minDays) return { reviews: 0, usd: null, basis: `Not enough history yet: ${days} day${days === 1 ? '' : 's'} of approved work, and ${minDays} are needed.` };
  const approvals = new Array<number>(days).fill(0);
  const dollars = new Array<number>(days).fill(0);
  for (const r of done) {
    const day = Math.min(days - 1, Math.floor((now - Date.parse(r.card.doneAt!)) / DAY_MS));
    approvals[day] += 1;
    dollars[day] += r.runs.reduce((n, x) => n + (x.costUsd ?? 0), 0);
  }
  const perDay = median(approvals)!;
  const usdPerDay = median(dollars)!;
  return {
    reviews: Math.round(perDay * windowDays),
    usd: unitRound(usdPerDay * windowDays),
    basis: `Based on ${days} day${days === 1 ? '' : 's'} of history: ${perDay} approval${perDay === 1 ? '' : 's'} and $${unitRound(usdPerDay).toFixed(2)} a day, over ${windowDays} days.`,
  };
}
