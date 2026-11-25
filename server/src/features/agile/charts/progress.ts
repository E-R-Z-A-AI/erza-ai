import type { RoundDay, RoundProgress } from '../../../../../contracts/agile-charts.ts';
import type { Iteration, IterationChange } from '../../../../../contracts/iterations.ts';
import { DAY_MS } from '../../../shared/time.ts';
import type { WorkRecord } from '../../board/index.ts';
import { zonedDay, zonedTime } from '../../schedules/index.ts';
import { statusAt } from './timeline.ts';

export interface ProgressInput { iteration: Iteration; changes: IterationChange[]; records: readonly WorkRecord[]; zone: string; now: number }

const dayKey = (d: Date): string => d.toISOString().slice(0, 10);

function scopeAt(committed: readonly string[], changes: readonly IterationChange[], t: number): Set<string> {
  const scope = new Set(committed);
  for (const c of [...changes].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    if (Date.parse(c.at) > t) break;
    if (c.kind === 'added') scope.add(c.cardId); else scope.delete(c.cardId);
  }
  return scope;
}

export function buildProgress({ iteration: it, changes, records, zone, now }: ProgressInput): RoundProgress {
  const from = Date.parse(it.committedAt ?? it.startsAt);
  const to = Date.parse(it.endsAt);
  const byId = new Map(records.map((r) => [r.card.id, r]));
  const last = zonedDay(new Date(to), zone).getTime();
  const days: RoundDay[] = [];
  let today: string | null = null;
  for (let d = zonedDay(new Date(from), zone).getTime(); d <= last; d += DAY_MS) {
    const day = new Date(d);
    const starts = zonedTime(day, 0, 0, zone).getTime();
    if (starts > now) break;
    const ends = zonedTime(new Date(d + DAY_MS), 0, 0, zone).getTime() - 1;
    const at = Math.min(ends, now);
    if (now <= ends) today = dayKey(day);
    const scope = scopeAt(it.committedCardIds, changes, at);
    let finished = 0;
    let approved = 0;
    for (const id of scope) {
      const rec = byId.get(id);
      if (!rec) continue;
      const done = rec.card.doneAt !== null && Date.parse(rec.card.doneAt) <= at;
      if (done) approved++;
      const s = statusAt(rec, at);
      if (done || s === 'in_review' || s === 'done') finished++;
    }
    days.push({ day: dayKey(day), scope: [...scope].filter((id) => byId.has(id)).length, finished, approved });
  }
  return { iterationId: it.id, from: it.committedAt ?? it.startsAt, to: it.endsAt, today, days };
}
