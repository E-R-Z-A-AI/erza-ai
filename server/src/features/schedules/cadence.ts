import type { ScheduleCadence } from '../../../../contracts/api.ts';
import { cronDue, cronNext, cronProblem } from './cadence-cron.ts';
import { machineZone, zonedDay, zonedTime } from './zone.ts';
import { DAY_MS } from '../../shared/time.ts';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const AT = /^([01]\d|2[0-3]):([0-5]\d)$/;
const WEEK = 7;

// minutes: the smallest gap a minute or cron schedule may have, the cron runs sampled for it and the schedule's zone.
export function cadenceProblem(c: unknown, maxIntervalHours: number, minutes: { min: number; sample: number; zone: string }): string | null {
  if (!c || typeof c !== 'object') return 'cadence must be { kind: "daily", at: "HH:MM" }, { kind: "monthly", at: "HH:MM", day } or { kind: "interval", hours }.';
  const v = c as Record<string, unknown>;
  if (v.kind === 'cron') return cronProblem(v.expr, minutes.zone, minutes.min, minutes.sample);
  if (v.kind === 'minutes') {
    return Number.isInteger(v.every) && (v.every as number) >= minutes.min && (v.every as number) <= 59 ? null : `every must be whole minutes from ${minutes.min} (ACC_SCHEDULE_MIN_INTERVAL_MINUTES) to 59.`;
  }
  if (v.kind === 'interval') {
    return Number.isInteger(v.hours) && (v.hours as number) >= 1 && (v.hours as number) <= maxIntervalHours ? null : `hours must be a whole number from 1 to ${maxIntervalHours}.`;
  }
  if (v.kind !== 'daily' && v.kind !== 'monthly') return 'cadence kind must be daily, monthly, interval, minutes or cron.';
  if (typeof v.at !== 'string' || !AT.test(v.at)) return 'at must be a time as HH:MM, 00:00 to 23:59.';
  if (v.kind === 'monthly') return Number.isInteger(v.day) && (v.day as number) >= 1 && (v.day as number) <= 31 ? null : 'day must be a day of the month, 1 to 31.';
  if (v.days === undefined) return null;
  const days = v.days;
  if (!Array.isArray(days) || !days.length || !days.every((d) => Number.isInteger(d) && d >= 0 && d < WEEK) || new Set(days).size !== days.length) {
    return 'days must be a non-empty list of distinct weekdays, 0 (Sunday) to 6.';
  }
  return null;
}

export function cleanCadence(c: ScheduleCadence): ScheduleCadence {
  if (c.kind === 'interval') return { kind: 'interval', hours: c.hours };
  if (c.kind === 'minutes') return { kind: 'minutes', every: c.every };
  if (c.kind === 'cron') return { kind: 'cron', expr: c.expr.trim().replace(/\s+/g, ' ') };
  if (c.kind === 'monthly') return { kind: 'monthly', at: c.at, day: c.day };
  return { kind: 'daily', at: c.at, ...(c.days ? { days: [...c.days].sort((a, b) => a - b) } : {}) };
}

// The first slot strictly after `after`. Interval slots count from the anchor; daily slots are wall-clock time in the zone.
const stepMs = (c: Extract<ScheduleCadence, { kind: 'interval' | 'minutes' }>): number => (c.kind === 'interval' ? c.hours * HOUR_MS : c.every * MINUTE_MS);

export function nextDue(c: ScheduleCadence, after: Date, zone = machineZone()): Date {
  if (c.kind === 'interval' || c.kind === 'minutes') return new Date(after.getTime() + stepMs(c));
  if (c.kind === 'cron') { const next = cronNext(c.expr, after, zone); if (next) return next; throw new Error('A cron expression that never runs again.'); }
  const [hh, mm] = c.at.split(':').map(Number);
  const today = zonedDay(after, zone);
  const span = c.kind === 'monthly' ? MONTHS_AHEAD : WEEK;
  for (let d = 0; d <= span; d++) {
    const day = new Date(today.getTime() + d * DAY_MS);
    const slot = zonedTime(day, hh, mm, zone);
    if (slot > after && (c.kind === 'monthly' ? day.getUTCDate() === monthDay(day, c.day) : !c.days || c.days.includes(day.getUTCDay()))) return slot;
  }
  throw new Error('A cadence with no matching day.');
}

// Two months of days always holds the next slot, whatever the month lengths.
const MONTHS_AHEAD = 62;
const monthDay = (day: Date, wanted: number) => Math.min(wanted, new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate());

// The slots after the anchor that are due by now: how many, and the latest of them. cronCap: the most cron slots counted one by one.
export function dueSlots(c: ScheduleCadence, anchor: Date, now: Date, zone = machineZone(), cronCap = Number.POSITIVE_INFINITY): { count: number; latest: Date } | null {
  if (c.kind === 'cron') return cronDue(c.expr, anchor, now, zone, cronCap);
  const first = nextDue(c, anchor, zone);
  if (first > now) return null;
  if (c.kind === 'interval' || c.kind === 'minutes') {
    const step = stepMs(c);
    const count = Math.floor((now.getTime() - anchor.getTime()) / step);
    return { count, latest: new Date(anchor.getTime() + count * step) };
  }
  let latest = first;
  let count = 1;
  for (let next = nextDue(c, latest, zone); next <= now; next = nextDue(c, latest, zone)) { latest = next; count++; }
  return { count, latest };
}
