import type { EstimateRow } from '../../../../../contracts/agile-charts.ts';
import { median } from '../median.ts';
import { approvedIn, type Worked } from '../estimate/velocity.ts';

export type EstimateTrail = ReadonlyMap<string, readonly { at: string; usd: number }[]>;

function standingAtStart(trail: readonly { at: string; usd: number }[] | undefined, startedAt: string | undefined): number | null {
  if (!trail?.length) return null;
  const t = startedAt ? Date.parse(startedAt) : Infinity;
  return (trail.filter((e) => Date.parse(e.at) <= t).at(-1) ?? trail[0]).usd;
}

export function buildEstimateRows(worked: readonly Worked[], trail: EstimateTrail, from: number, to: number, max: number): { rows: EstimateRow[]; medianRatio: number | null; noEstimate: number } {
  const approved = approvedIn(worked, from, to).filter((w) => w.rec.card.kind !== 'epic');
  const first = (w: Worked): number | null => standingAtStart(trail.get(w.rec.card.id), w.rec.runs[0]?.startedAt) ?? w.actual.estimate?.usd ?? null;
  const priced = approved.filter((w) => first(w) !== null);
  const rows = priced.map((w): EstimateRow => {
    const estimateUsd = first(w)!;
    const known = w.actual.unknownRuns === 0;
    return {
      cardId: w.rec.card.id, number: w.rec.card.number, title: w.rec.card.title, estimateUsd,
      actualUsd: known ? w.actual.usd : null, unknownRuns: w.actual.unknownRuns, ratio: known && estimateUsd > 0 ? w.actual.usd / estimateUsd : null, doneAt: w.rec.card.doneAt!,
    };
  });
  const miss = (r: EstimateRow) => (r.ratio === null ? -1 : Math.abs(r.ratio - 1));
  rows.sort((a, b) => miss(b) - miss(a) || a.number - b.number);
  return { rows: rows.slice(0, max), medianRatio: median(rows.flatMap((r) => (r.ratio === null ? [] : [r.ratio]))), noEstimate: approved.length - priced.length };
}
