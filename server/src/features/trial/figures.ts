import type { TrialFigure, TrialMeasure, TrialUnit } from '../../../../contracts/api.ts';

// A measure as one slice computes it; paired with the slice before into a TrialMeasure.
export interface Reading { id: string; label: string; unit: TrialUnit; value: number | null; count: number; note?: string }

export const count = (id: string, label: string, n: number, note?: string): Reading => ({ id, label, unit: 'count', value: n, count: n, note });
export const share = (id: string, label: string, part: number, whole: number, note?: string): Reading => ({ id, label, unit: 'share', value: whole ? part : null, count: whole, note });

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, z) => a - z);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const typical = (id: string, label: string, unit: TrialUnit, values: number[], note?: string): Reading => ({ id, label, unit, value: median(values), count: values.length, note });

const figure = (r: Reading, min: number): TrialFigure => ({ value: r.value, count: r.count, enough: r.count >= min });

// No comparison unless both periods stand on enough.
export function pair(now: Reading[], before: Reading[], min: number): TrialMeasure[] {
  const earlier = new Map(before.map((r) => [r.id, r]));
  return now.map((r) => {
    const f = figure(r, min);
    const b = earlier.get(r.id);
    const prev = b ? figure(b, min) : null;
    return { id: r.id, label: r.label, unit: r.unit, now: f, previous: f.enough && prev?.enough ? prev : null, ...(r.note ? { note: r.note } : {}) };
  });
}
