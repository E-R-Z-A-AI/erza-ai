import type { DashboardActivity, DashboardRange } from '../../../../contracts/api.ts';
import { bucketLabel, day } from '../../shared/charts/format.ts';
import type { Bucket, ChartState } from '../../shared/charts/types.ts';

export const RANGE_LABEL: Record<DashboardRange, string> = { today: 'Today', '7d': '7 days', '30d': '30 days', '90d': '90 days' };
export const RANGE_SPAN: Record<DashboardRange, string> = { today: 'today', '7d': 'in the last 7 days', '30d': 'in the last 30 days', '90d': 'in the last 90 days' };
export const PER_UNIT = { hour: 'per hour', day: 'per day', week: 'per week' } as const;

// A bucket lies before the records when it ends before the first recorded session began.
export function chartBuckets(a: DashboardActivity, from: string | null): Bucket[] {
  const start = from ? Date.parse(from) : Infinity;
  return a.buckets.map((b, i) => {
    const end = a.buckets[i + 1] ?? a.end;
    return { start: b, end, label: bucketLabel(b, a.unit), long: bucketLabel(b, a.unit, true), before: Date.parse(end) <= start };
  });
}

// Empty when nothing happened in the range; days before the first record draw as "no record".
export function stateOf(buckets: Bucket[], from: string | null, hasData: boolean, nothing: string): ChartState {
  if (!from) return { kind: 'empty', text: 'No chat has run yet. Charts fill in once an agent works on a task.' };
  return hasData ? { kind: 'ok' } : { kind: 'empty', text: nothing };
}

export const sum = (values: (number | null)[]): number => values.reduce<number>((n, v) => n + (v ?? 0), 0);

// A runtime's display name comes from the bridge's providers; an unknown id reads as itself, '' is the merged rest.
export const agentLabel = (provider: string, model: string | null, name: (id: string) => string): string =>
  provider === '' ? 'Other agents' : model ? `${name(provider)} · ${model}` : `${name(provider)} · its default model`;
