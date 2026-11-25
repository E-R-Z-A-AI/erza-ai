import type { CardCost } from '../../../../../contracts/estimate.ts';
import { dollars } from '../estimateWords.ts';

export function costWords(c: CardCost | undefined): string {
  if (!c) return '';
  const est = c.estimateUsd === null ? 'no estimate' : `estimate ${dollars(c.estimateUsd)}`;
  const spent = c.unknownRuns > 0 && c.actualUsd === 0 ? 'cost unknown' : c.actualUsd > 0 || c.unknownRuns > 0 ? `cost ${dollars(c.actualUsd)}${c.unknownRuns > 0 ? ' and more unknown' : ''}` : '';
  return [est, spent].filter(Boolean).join(', ');
}

export function CostFigures({ cost }: { cost: CardCost | undefined }) {
  const words = costWords(cost);
  return words ? <span className="text-meta text-muted tabular-nums">{words}</span> : null;
}
