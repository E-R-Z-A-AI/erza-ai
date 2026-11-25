import type { WorkReports } from '../../../../../contracts/agile-charts.ts';
import { bucketTable, ChartFrame, DataTable, mark, money, moneyTick, StackedBars, type Bucket, type Series } from '../../../shared/charts/index.ts';
import { workHref } from '../nav/index.ts';
import { costFigure, costLine } from './reportWords.ts';

const SPENT = mark('text-chart-1');

export function CostByRound({ projectId, reports }: { projectId: string; reports: WorkReports }) {
  const { periods, by } = reports;
  const buckets: Bucket[] = periods.map((p) => ({ start: p.from, end: p.to, label: p.label, long: `${p.label}${p.running ? ' (so far)' : ''}`, before: false }));
  const series: Series[] = [{ id: 'usd', label: 'Spent', values: periods.map((p) => p.usd), swatch: SPENT }];
  const gaps = periods.map((p) => (p.unknownRuns > 0 && p.usd === 0 ? `${p.unknownRuns} ${p.unknownRuns === 1 ? 'run' : 'runs'} reported no cost` : null));
  const has = periods.some((p) => p.usd > 0 || p.unknownRuns > 0);
  const { columns, rows } = bucketTable(buckets, series, money, gaps);
  const withLimits = periods.some((p) => p.limitUsd !== null);
  return (
    <ChartFrame title={by === 'round' ? 'Cost, round by round' : 'Cost, week by week'} level={2} figure={costLine(periods, by)}
      state={has ? { kind: 'ok' } : { kind: 'empty', text: by === 'round' ? 'Needs one finished round.' : 'Needs one week with an approved card.' }}
      keys={[{ swatch: SPENT, label: 'Spent' }]} note={withLimits ? 'A short line across a column marks that round’s money limit.' : undefined}
      table={<DataTable caption="Money spent in each period" columns={[...columns, { label: 'Limit', numeric: true }]} rows={rows.map((r, i) => [...r, periods[i].limitUsd === null ? 'none' : money(periods[i].limitUsd!)])} />}>
      <StackedBars label="Money spent in each period" buckets={buckets} series={series} format={money} tick={moneyTick} gaps={gaps} caps={periods.map(costFigure)} limits={periods.map((p) => p.limitUsd)}
        selectHint="Click or press Enter to open the round" onSelect={by === 'round' ? (i) => { const id = periods[i].id; if (id) window.location.hash = workHref(projectId, 'rounds', id); } : undefined} />
    </ChartFrame>
  );
}
