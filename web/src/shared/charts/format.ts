import type { DashboardUnit } from '../../../../contracts/api.ts';

// Numbers in the browser's own locale, so digits are whatever the rest of the app shows.
const compactFormat = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const wholeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const usd = (digits: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits });

export const compact = (n: number): string => (Math.abs(n) < 1000 ? wholeFormat.format(n) : compactFormat.format(n));
export const whole = (n: number): string => wholeFormat.format(n);

export function money(n: number): string {
  if (n === 0) return usd(2).format(0);
  if (Math.abs(n) < 0.01) return `< ${usd(2).format(0.01)}`;
  return usd(Math.abs(n) >= 1000 ? 0 : 2).format(n);
}

// An axis tick: whole dollars drop the cents.
export const moneyTick = (n: number): string => (Number.isInteger(n) ? usd(0).format(n) : money(n));

export const percent = (part: number, total: number): string => (total ? `${Math.round((part / total) * 100)}%` : '—');

// 45 s, 2 min 10 s, 1 h 5 min, 2 d 3 h: two units at most.
export function span(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

// A bucket's name: short under the axis, long in a tooltip or table.
export function bucketLabel(start: string, unit: DashboardUnit, long = false): string {
  const d = new Date(start);
  if (unit === 'hour') return long ? `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : d.toLocaleTimeString(undefined, { hour: '2-digit' });
  if (unit === 'week') return long ? `Week of ${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}` : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return long ? d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const day = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
