import type { DashboardRange, DashboardUnit } from '../../../../contracts/api.ts';

const HOUR_MS = 3_600_000;

export interface Buckets { unit: DashboardUnit; starts: number[]; end: number }

const dayStart = (t: number, offset = 0) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime(); };
// Weeks start on Monday.
const weekStart = (t: number) => { const day = new Date(t).getDay(); return dayStart(t, -((day + 6) % 7)); };

// Calendar steps in local time, so a day across a clock change has 23 or 25 hours and still ends at midnight.
export function rangeBuckets(range: DashboardRange, now: Date): Buckets {
  const t = now.getTime();
  if (range === 'today') {
    const from = dayStart(t);
    const end = dayStart(t, 1);
    const starts: number[] = [];
    for (let h = from; h < end; h += HOUR_MS) starts.push(h);
    return { unit: 'hour', starts, end };
  }
  if (range === '90d') {
    const last = weekStart(t);
    const starts = Array.from({ length: 13 }, (_, i) => { const d = new Date(last); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (12 - i) * 7).getTime(); });
    return { unit: 'week', starts, end: dayStart(last, 7) };
  }
  const days = range === '7d' ? 7 : 30;
  return { unit: 'day', starts: Array.from({ length: days }, (_, i) => dayStart(t, i - days + 1)), end: dayStart(t, 1) };
}

// -1 when t falls outside every bucket.
export function bucketOf(b: Buckets, t: number): number {
  if (t < b.starts[0] || t >= b.end) return -1;
  let lo = 0;
  let hi = b.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (b.starts[mid] <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export const inRange = (b: Buckets, t: number): boolean => t >= b.starts[0] && t < b.end;
