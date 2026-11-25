import type { PeriodSummary } from '../../../../../contracts/agile-charts.ts';
import type { Iteration } from '../../../../../contracts/iterations.ts';
import type { IterationReview } from '../../../../../contracts/rituals.ts';
import { DAY_MS } from '../../../shared/time.ts';
import { zonedDay } from '../../schedules/index.ts';
import { approvedIn, type Worked } from '../estimate/velocity.ts';

const dayLabel = (iso: string, zone: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: zone });

export function roundPeriods(rounds: readonly { iteration: Iteration; review: IterationReview }[], now: number, zone: string): PeriodSummary[] {
  return rounds
    .filter(({ iteration: it }) => it.state !== 'planned')
    .sort((a, b) => Date.parse(a.iteration.startsAt) - Date.parse(b.iteration.startsAt))
    .map(({ iteration: it, review: r }) => ({
      id: it.id, label: it.name, from: it.committedAt ?? it.startsAt, to: it.endsAt, running: it.state === 'active' && Date.parse(it.endsAt) > now,
      planned: r.committed, inRound: it.cardIds.length, approved: r.approved,
      usd: r.usd.spent, unknownRuns: r.usd.unknownRuns, limitUsd: it.capacity.usd,
    }))
    .map((p) => ({ ...p, label: p.label || dayLabel(p.from, zone) }));
}

export function weekPeriods(worked: readonly Worked[], weeks: number, now: number, zone: string): PeriodSummary[] {
  const today = zonedDay(new Date(now), zone).getTime();
  const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY_MS;
  const out: PeriodSummary[] = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const from = monday - w * 7 * DAY_MS;
    const to = from + 7 * DAY_MS - 1;
    const approved = approvedIn(worked, from, to);
    out.push({
      id: null, label: dayLabel(new Date(from).toISOString(), 'UTC'), from: new Date(from).toISOString(), to: new Date(to).toISOString(), running: w === 0,
      planned: null, inRound: approved.length, approved: approved.length,
      usd: approved.reduce((n, a) => n + a.actual.usd, 0), unknownRuns: approved.reduce((n, a) => n + a.actual.unknownRuns, 0), limitUsd: null,
    });
  }
  return out;
}
