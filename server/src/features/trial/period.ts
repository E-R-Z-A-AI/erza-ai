import type { TrialPeriod } from '../../../../contracts/api.ts';

import { DAY_MS as DAY } from '../../shared/time.ts';
const DAYS: Record<TrialPeriod, number> = { '7d': 7, '30d': 30, '90d': 90 };

export interface Window { from: number; to: number }

// The chosen period ending now, and the same length just before it, for comparison.
export function windows(period: TrialPeriod, now = Date.now()): { now: Window; before: Window } {
  const span = DAYS[period] * DAY;
  return { now: { from: now - span, to: now }, before: { from: now - 2 * span, to: now - span } };
}

export const within = (w: Window, t: number | null): boolean => t !== null && t >= w.from && t < w.to;
