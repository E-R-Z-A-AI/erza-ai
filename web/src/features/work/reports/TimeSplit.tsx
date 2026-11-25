import type { WorkReports } from '../../../../../contracts/agile-charts.ts';
import { ChartFrame, DataTable, mark, SegmentBar } from '../../../shared/charts/index.ts';
import { hoursWords, timeLine } from './reportWords.ts';

const PARTS = [
  { key: 'agent', label: 'Agents working', tone: 'context', swatch: mark('text-chart-context') },
  { key: 'wait', label: 'Waiting for you', tone: 'warn', swatch: mark('text-chart-warn', 'hatch') },
  { key: 'blocked', label: 'Blocked', tone: 'edge', swatch: mark('text-chart-context', 'dots') },
] as const;

export function TimeSplit({ time }: { time: WorkReports['time'] }) {
  const values = { agent: time.agentMinutes, wait: time.reviewWaitMinutes, blocked: time.blockedMinutes };
  const total = values.agent + values.wait + values.blocked;
  const sentence = timeLine(time);
  return (
    <ChartFrame title="Where the time went" level={2} figure={sentence ?? undefined}
      state={sentence ? { kind: 'ok' } : { kind: 'empty', text: 'Needs an approved card with a run behind it.' }}
      table={<DataTable caption="Time cards spent in each state" columns={[{ label: 'State' }, { label: 'Time', numeric: true }]} rows={PARTS.map((p) => [p.label, hoursWords(values[p.key])])} />}>
      <div className="space-y-3">
        <SegmentBar label={sentence ?? 'Where the time went'} parts={PARTS.map((p) => ({ key: p.key, value: values[p.key], tone: p.tone }))} />
        <ul className="flex flex-wrap gap-x-6 gap-y-1 text-note">
          {PARTS.map((p) => <li key={p.key} className="flex items-baseline gap-2"><span className="text-muted">{p.label}</span><span className="font-semibold text-ink tabular-nums">{hoursWords(values[p.key])}</span><span className="text-faint">{total ? `${Math.round((values[p.key] / total) * 100)}%` : ''}</span></li>)}
        </ul>
      </div>
    </ChartFrame>
  );
}
