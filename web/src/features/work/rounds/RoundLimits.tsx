import type { IterationReview } from '../../../../../contracts/rituals.ts';
import { Meter } from '../../../shared/charts/index.ts';
import { dollars } from '../estimateWords.ts';

export function RoundLimits({ review }: { review: IterationReview }) {
  const { reviews, usd } = review;
  const over = usd.capacity !== null && usd.spent > usd.capacity;
  const unknown = usd.unknownRuns > 0 ? ` and ${usd.unknownRuns} ${usd.unknownRuns === 1 ? 'run' : 'runs'} reported no cost` : '';
  return (
    <aside aria-label="Limits" className="space-y-3 surface rounded-panel p-4">
      <h2 className="text-body font-semibold">Limits</h2>
      <Meter label="Limits for this round" rows={[
        { label: 'Reviews', value: reviews.done, limit: reviews.capacity > 0 ? reviews.capacity : null, figure: `${reviews.done} of ${reviews.capacity}`, none: `${reviews.done} done, no limit set`, over: reviews.capacity > 0 && reviews.done > reviews.capacity ? 'Over the limit' : null },
        { label: 'Money', value: usd.spent, limit: usd.capacity, figure: `${dollars(usd.spent)} of ${usd.capacity === null ? '' : dollars(usd.capacity)}`, none: 'No money limit', over: over ? `over by ${dollars(usd.spent - usd.capacity!)}` : null },
      ]} />
      {unknown && <p className="text-note text-muted">{dollars(usd.spent)} spent{unknown}.</p>}
    </aside>
  );
}
