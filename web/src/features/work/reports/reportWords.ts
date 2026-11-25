import type { EstimateRow, PeriodSummary, QueueHistory, TimeSplit, WorkReports } from '../../../../../contracts/agile-charts.ts';
import { dollars, plural } from '../estimateWords.ts';

const DOUBLE = 1.8;
const ON_ESTIMATE = [0.8, 1.25] as const;
const MINUTES_PER_HOUR = 60;
const PERCENT = 100;

export const hoursWords = (minutes: number): string => `${Number((minutes / MINUTES_PER_HOUR).toFixed(1))} h`;

const unit = (by: WorkReports['by']) => (by === 'round' ? 'round' : 'week');

export function approvedLine(periods: PeriodSummary[], by: WorkReports['by']): string {
  const done = periods.filter((p) => !p.running);
  const basis = done.length > 0 ? done : periods;
  if (basis.length === 0) return `Needs one ${by === 'round' ? 'finished round' : 'week with an approved card'}.`;
  const average = Math.round(basis.reduce((n, p) => n + p.approved, 0) / basis.length);
  const last = periods.at(-1)!;
  const of = last.planned === null ? `${plural(last.approved, 'card')} approved` : `${last.approved} of ${Math.max(last.planned, last.approved)}`;
  return `About ${plural(average, 'card')} approved a ${unit(by)}. ${last.label}${last.running ? ' so far' : ''}: ${of}.`;
}

export function costLine(periods: PeriodSummary[], by: WorkReports['by']): string {
  if (periods.length === 0) return `Needs one ${by === 'round' ? 'finished round' : 'week with an approved card'}.`;
  const total = periods.reduce((n, p) => n + p.usd, 0);
  const unknown = periods.reduce((n, p) => n + p.unknownRuns, 0);
  const overs = periods.filter((p) => p.limitUsd !== null && p.usd > p.limitUsd).map((p) => `${p.label} went ${dollars(p.usd - p.limitUsd!)} over its limit.`);
  const money = unknown > 0 && total === 0 ? 'Cost unknown' : dollars(total);
  return [`${money} over ${plural(periods.length, unit(by))}.`, ...overs, ...(unknown > 0 ? [`${plural(unknown, 'run')} reported no cost.`] : [])].join(' ');
}

export function waitingLine(q: QueueHistory, days: { day: string; waiting: number }[]): string {
  const now = q.points.at(-1)?.waiting ?? 0;
  const atLimit = q.limit > 0 ? days.filter((d) => d.waiting >= q.limit).length : 0;
  const limit = q.limit > 0 ? `At the limit on ${atLimit} of the last ${days.length} days. ` : '';
  return `${limit}${now === 0 ? 'Nothing waits now.' : `${now} wait${now === 1 ? 's' : ''} now.`}`;
}

export function estimateLine(e: { rows: EstimateRow[]; medianRatio: number | null }): string {
  const known = e.rows.filter((r) => r.ratio !== null);
  if (e.rows.length === 0) return 'Needs an approved card with an estimate.';
  if (e.medianRatio === null) return 'No approved card has an estimate and a known cost yet.';
  const typical = e.medianRatio >= ON_ESTIMATE[0] && e.medianRatio <= ON_ESTIMATE[1] ? 'Typically on estimate' : e.medianRatio > ON_ESTIMATE[1] ? 'Typically over estimate' : 'Typically under estimate';
  const doubles = known.filter((r) => r.ratio! >= DOUBLE).length;
  return `${typical}.${doubles > 0 ? ` ${doubles} of ${known.length} cards cost about double.` : ''}`;
}

export function timeLine(t: TimeSplit): string | null {
  const total = t.agentMinutes + t.reviewWaitMinutes + t.blockedMinutes;
  if (t.cards === 0 || total <= 0) return null;
  return `Cards spent ${Math.round((t.reviewWaitMinutes / total) * PERCENT)}% of their time waiting for you: ${hoursWords(t.reviewWaitMinutes)} of ${hoursWords(total)}.`;
}

export const costFigure = (p: Pick<PeriodSummary, 'usd' | 'unknownRuns'>): string => (p.unknownRuns > 0 && p.usd === 0 ? 'unknown' : dollars(p.usd));

export function dailyMax(q: QueueHistory): { day: string; waiting: number }[] {
  const out: { day: string; waiting: number }[] = [];
  const from = new Date(q.from);
  const to = Date.parse(q.to);
  const pts = q.points.map((p) => ({ at: Date.parse(p.at), waiting: p.waiting }));
  for (let start = new Date(from.getFullYear(), from.getMonth(), from.getDate()); start.getTime() <= to; start = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)) {
    const a = start.getTime();
    const b = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1).getTime();
    const before = pts.filter((p) => p.at <= a).at(-1)?.waiting ?? 0;
    const inside = pts.filter((p) => p.at > a && p.at < b).map((p) => p.waiting);
    out.push({ day: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`, waiting: Math.max(before, ...inside) });
  }
  return out;
}
