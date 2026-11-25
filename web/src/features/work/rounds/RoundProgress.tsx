import type { RoundProgress as Progress } from '../../../../../contracts/agile-charts.ts';
import { ChartFrame, DataTable, Lines, mark, whole } from '../../../shared/charts/index.ts';
import { useLiveRefresh } from '../../../shared/live.ts';
import { useResource } from '../../../shared/useResource.ts';
import { progressPath } from '../iterationsApi.ts';
import { progressLine } from './roundWords.ts';

const SCOPE = mark('text-chart-context');
const FINISHED = mark('text-chart-context', 'hatch');
const APPROVED = mark('text-chart-ok');

const dayWords = (iso: string, long = false) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric' });

export function RoundProgress({ projectId, roundId, added }: { projectId: string; roundId: string; added: number }) {
  const data = useResource<Progress>(progressPath(projectId, roundId));
  useLiveRefresh(['board-changed'], () => { void data.reload(); });
  const p = data.data;
  if (!p) return <ChartFrame title="How far this round is" level={2} state={{ kind: 'empty', text: data.error ?? 'Reading the round...' }}><span /></ChartFrame>;
  const last = p.days.at(-1);
  const state = p.days.length < 2 ? { kind: 'empty' as const, text: p.days.length === 0 ? 'Starts when you press Start this round.' : 'Needs a second day of the round.' } : { kind: 'ok' as const };
  const today = p.today ? p.days.findIndex((d) => d.day === p.today) : -1;
  const waiting = last ? last.finished - last.approved : 0;
  const series = [
    { id: 'scope', label: 'In the round', values: p.days.map((d) => d.scope), swatch: SCOPE, step: true, end: last ? `${last.scope} in the round` : undefined },
    { id: 'finished', label: 'Finished by agents', values: p.days.map((d) => d.finished), swatch: FINISHED, light: true },
    { id: 'approved', label: 'Approved by you', values: p.days.map((d) => d.approved), swatch: APPROVED, end: last ? `${last.approved} approved` : undefined },
  ];
  const points = p.days.map((d) => ({ label: dayWords(d.day), long: dayWords(d.day, true) }));
  return (
    <ChartFrame title="How far this round is" level={2} figure={progressLine(p, added)} state={state}
      keys={[...series.map((s) => ({ swatch: s.swatch, label: s.label })), { swatch: mark('text-chart-warn', 'hatch'), label: 'Waiting for you (the space between)' }]}
      table={<DataTable caption="How far this round is, day by day" columns={[{ label: 'Day' }, { label: 'In the round', numeric: true }, { label: 'Finished by agents', numeric: true }, { label: 'Approved by you', numeric: true }, { label: 'Waiting for you', numeric: true }]}
        rows={p.days.map((d) => [dayWords(d.day, true), whole(d.scope), whole(d.finished), whole(d.approved), whole(d.finished - d.approved)])} />}>
      <Lines label="How far this round is" points={points} series={series} format={whole} today={today >= 0 ? today : null}
        gap={{ upper: 'finished', lower: 'approved', text: waiting > 0 ? `${waiting} waiting for you` : '' }} />
    </ChartFrame>
  );
}
