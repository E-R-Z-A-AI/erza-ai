import type { WorkReports } from '../../../../../contracts/agile-charts.ts';
import { bucketTable, ChartFrame, DataTable, mark, StackedBars, whole, type Bucket, type Series } from '../../../shared/charts/index.ts';
import { workHref } from '../nav/index.ts';
import { approvedLine } from './reportWords.ts';

const APPROVED = mark('text-chart-ok');
const REST = mark('text-chart-context', 'hatch');

export function ApprovedByRound({ projectId, reports }: { projectId: string; reports: WorkReports }) {
  const { periods, by } = reports;
  const buckets: Bucket[] = periods.map((p) => ({ start: p.from, end: p.to, label: p.label, long: `${p.label}${p.running ? ' (so far)' : ''}`, before: false }));
  const total = (p: (typeof periods)[number]) => Math.max(p.planned ?? p.approved, p.inRound, p.approved);
  const series: Series[] = [
    { id: 'approved', label: 'Approved', values: periods.map((p) => p.approved), swatch: APPROVED },
    ...(by === 'round' ? [{ id: 'rest', label: 'Not approved', values: periods.map((p) => total(p) - p.approved), swatch: REST }] : []),
  ];
  const has = periods.some((p) => p.approved > 0 || (p.planned ?? 0) > 0);
  const caps = periods.map((p) => (by === 'round' ? `${p.approved} of ${total(p)}` : String(p.approved)));
  const { columns, rows } = bucketTable(buckets, series, whole);
  return (
    <ChartFrame title={by === 'round' ? 'Approved, round by round' : 'Approved, week by week'} level={2} figure={approvedLine(periods, by)}
      state={has ? { kind: 'ok' } : { kind: 'empty', text: by === 'round' ? 'Needs one finished round.' : 'Needs one week with an approved card.' }}
      keys={series.map((s) => ({ swatch: s.swatch, label: s.label }))} table={<DataTable caption="Cards approved in each period" columns={columns} rows={rows} />}>
      <StackedBars label="Cards approved in each period" buckets={buckets} series={series} format={whole} caps={caps}
        selectHint="Click or press Enter to open the round" onSelect={by === 'round' ? (i) => { const id = periods[i].id; if (id) window.location.hash = workHref(projectId, 'rounds', id); } : undefined} />
    </ChartFrame>
  );
}
