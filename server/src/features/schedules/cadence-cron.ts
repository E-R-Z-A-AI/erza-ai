import { Cron } from 'croner';
import { MINUTE_MS } from '../../shared/time.ts';

// croner strips milliseconds and looks strictly before the reference.
const SECOND_MS = 1_000;

// 5-part mode refuses a seconds or year field; day-of-month and day-of-week match on either, like classic cron.
const job = (expr: string, zone: string) => new Cron(expr, { paused: true, mode: '5-part', timezone: zone });

// The smallest gap in minutes between the next `sample` runs; Infinity when it runs fewer than twice.
export function cronGapMinutes(expr: string, zone: string, sample: number, from = new Date()): number {
  const runs = job(expr, zone).nextRuns(sample, from);
  let gap = Number.POSITIVE_INFINITY;
  for (let i = 1; i < runs.length; i++) gap = Math.min(gap, (runs[i].getTime() - runs[i - 1].getTime()) / MINUTE_MS);
  return gap;
}

export function cronProblem(expr: unknown, zone: string, minGapMinutes: number, sample: number): string | null {
  if (typeof expr !== 'string' || !expr.trim()) return 'expr must be a cron expression of five fields, such as "*/15 * * * *".';
  let gap: number;
  try {
    if (!job(expr, zone).nextRun()) return 'This cron expression never runs.';
    gap = cronGapMinutes(expr, zone, sample);
  } catch (error) {
    return `This cron expression cannot be used: ${error instanceof Error ? error.message : String(error)}. It needs five fields: minute, hour, day of month, month, day of week.`;
  }
  return gap < minGapMinutes ? `This cron expression runs as often as every ${gap} minute(s); the smallest gap allowed is ${minGapMinutes} minutes (ACC_SCHEDULE_MIN_INTERVAL_MINUTES).` : null;
}

export const cronNext = (expr: string, after: Date, zone: string): Date | null => job(expr, zone).nextRun(after);

export const cronNextRuns = (expr: string, after: Date, zone: string, n: number): Date[] => job(expr, zone).nextRuns(n, after);

export const cronLatest = (expr: string, atOrBefore: Date, zone: string): Date | null =>
  job(expr, zone).previousRuns(1, new Date(atOrBefore.getTime() + SECOND_MS))[0] ?? null;

// Counts by loop up to `cap`; past the cap the count stops there and the latest slot is looked up directly.
export function cronDue(expr: string, anchor: Date, now: Date, zone: string, cap: number): { count: number; latest: Date } | null {
  let latest: Date | null = null;
  let count = 0;
  for (let next = cronNext(expr, anchor, zone); next && next <= now; next = cronNext(expr, next, zone)) {
    latest = next;
    if (++count >= cap) return { count, latest: cronLatest(expr, now, zone) ?? latest };
  }
  return latest ? { count, latest } : null;
}
