import type { WorkReports } from '../../../../../contracts/agile-charts.ts';
import { ChartFrame, DataTable, money, moneyTick, PairRows } from '../../../shared/charts/index.ts';
import { plural } from '../estimateWords.ts';
import { CardLink } from '../nav/index.ts';
import { estimateLine } from './reportWords.ts';

const costWords = (r: WorkReports['estimates']['rows'][number]) => (r.actualUsd === null ? `unknown: ${plural(r.unknownRuns, 'run')} reported no cost` : `${money(r.actualUsd)} against ${money(r.estimateUsd)}`);

export function EstimateAgainstCost({ projectId, prefix, estimates }: { projectId: string; prefix: string; estimates: WorkReports['estimates'] }) {
  const { rows, noEstimate } = estimates;
  return (
    <ChartFrame title="Estimate against cost" level={2} figure={estimateLine(estimates)}
      state={rows.length > 0 ? { kind: 'ok' } : { kind: 'empty', text: 'Needs an approved card with an estimate.' }}
      note={<>Hollow dot: the estimate when the card first started. Solid dot: what it cost.{noEstimate > 0 && ` ${plural(noEstimate, 'approved card')} had no estimate and ${noEstimate === 1 ? 'is' : 'are'} left out.`}</>}
      table={<DataTable caption="Estimate and cost of each approved card" columns={[{ label: 'Card' }, { label: 'Estimate', numeric: true }, { label: 'Cost', numeric: true }, { label: 'Cost against estimate', numeric: true }]}
        rows={rows.map((r) => [`${prefix}-${r.number} ${r.title}`, money(r.estimateUsd), r.actualUsd === null ? 'unknown' : money(r.actualUsd), r.ratio === null ? 'unknown' : `${r.ratio.toFixed(2)} times`])} />}>
      <PairRows label="Estimate against cost, one row for each approved card" beforeLabel="the estimate" afterLabel="the cost"
        rows={rows.map((r) => ({ id: r.cardId, label: <CardLink projectId={projectId} prefix={prefix} card={{ id: r.cardId, number: r.number, title: r.title }} />, before: r.estimateUsd, after: r.actualUsd, text: r.ratio === null ? 'unknown' : `${r.ratio.toFixed(1)}×`, detail: costWords(r) }))} format={moneyTick} />
    </ChartFrame>
  );
}
