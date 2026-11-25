import type { WorkReports } from '../../../../../contracts/agile-charts.ts';
import { ChartFrame, DataTable, Lines, mark, whole } from '../../../shared/charts/index.ts';
import { workHref } from '../nav/index.ts';
import { dailyMax, waitingLine } from './reportWords.ts';

const WAITING = mark('text-chart-warn');
const dayWords = (iso: string, long = false) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, long ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' });

export function WaitingForYou({ projectId, queue }: { projectId: string; queue: WorkReports['queue'] }) {
  const days = dailyMax(queue);
  const has = queue.points.some((p) => p.waiting > 0);
  const points = days.map((d) => ({ label: dayWords(d.day), long: dayWords(d.day, true) }));
  return (
    <ChartFrame title="Waiting for you" level={2} figure={waitingLine(queue, days)}
      state={has ? { kind: 'ok' } : { kind: 'empty', text: 'Nothing has waited for you in this time.' }}
      keys={[{ swatch: WAITING, label: 'Cards waiting for your review, most in a day' }]}
      note={<>Counts cards in review. A chat waiting on a tool approval and past changes to the limit are not kept, so they are not drawn. <a href={workHref(projectId)} className="text-ink underline">See what waits now</a></>}
      table={<DataTable caption="Most cards waiting for you, by day" columns={[{ label: 'Day' }, { label: 'Waiting for you', numeric: true }]} rows={days.map((d) => [dayWords(d.day, true), whole(d.waiting)])} />}>
      <Lines label="Cards waiting for you, by day" points={points} series={[{ id: 'waiting', label: 'Waiting for you', values: days.map((d) => d.waiting), swatch: WAITING, step: true, area: true }]} format={whole}
        reference={queue.limit > 0 ? { value: queue.limit, text: `Limit ${queue.limit}` } : undefined} />
    </ChartFrame>
  );
}
