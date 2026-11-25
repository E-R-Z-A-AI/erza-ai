import type { IterationPlan, IterationVerdict } from '../../../../../contracts/iterations.ts';
import { dollars, plural } from '../estimateWords.ts';

const OVER: Record<Exclude<IterationVerdict, 'within'>, string> = {
  'over-reviews': 'That is more reviews than you can give.',
  'over-usd': 'That is more money than your limit.',
  'over-both': 'That is more reviews and more money than your limits.',
};

export function fitLine(plan: IterationPlan): string {
  const { load, verdict } = plan;
  if (load.cards === 0) return 'No cards in this round yet.';
  const money = load.estimatedUsd === null ? 'no estimated money' : dollars(load.estimatedUsd);
  const bare = load.unestimated ? ` ${plural(load.unestimated, 'card has', 'cards have')} no estimate and count as one review each.` : '';
  return `${plural(load.cards, 'card')}, about ${plural(load.estimatedReviews, 'review')} and ${money}.${bare} ${verdict === 'within' ? 'That fits.' : OVER[verdict]}`;
}

export const startLabel = (plan: IterationPlan | null, overAsked: boolean): string => (overAsked || (plan && plan.verdict !== 'within') ? 'Start anyway' : 'Start this round');

export function suggestionLine(s: IterationPlan['suggested']): string | null {
  if (s.reviews <= 0 && s.usd === null) return null;
  return `${plural(s.reviews, 'review')}${s.usd === null ? '' : ` and ${dollars(s.usd)}`}`;
}
