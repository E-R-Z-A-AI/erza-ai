import type { TrialFigure, TrialUnit } from '../../../../contracts/api.ts';
import { duration } from '../../shared/format.ts';

const HOUR = 3_600_000;

function amount(unit: TrialUnit, v: number): string {
  if (unit === 'usd') return `$${v.toFixed(v < 1 ? 3 : 2)}`;
  if (unit === 'duration') return v >= HOUR ? `${Math.floor(v / HOUR)} h ${Math.round((v % HOUR) / 60_000)} min` : duration(Math.round(v));
  return Math.round(v).toLocaleString();
}

// A plain count is a fact; rates and typical values are judged against the threshold.
export const judged = (unit: TrialUnit) => unit !== 'count';

// The words for one figure, the count behind it always said; a rate shows its percentage only on enough.
export function figureText(unit: TrialUnit, f: TrialFigure): { main: string; behind: string | null } {
  if (unit === 'count') return { main: amount(unit, f.value ?? 0), behind: null };
  if (f.value === null) return { main: unit === 'share' ? 'none yet' : 'nothing reported', behind: null };
  if (unit === 'share') return f.enough ? { main: `${Math.round((f.value / f.count) * 100)}%`, behind: `${f.value} of ${f.count}` } : { main: `${f.value} of ${f.count}`, behind: null };
  return { main: amount(unit, f.value), behind: `over ${f.count} chat${f.count === 1 ? '' : 's'}` };
}
