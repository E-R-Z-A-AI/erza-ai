import type { ExpressionFunction, ExpressionLimits } from '../functions.ts';
import { kind } from '../values.ts';
import { capped, text, whole } from './args.ts';

const DAY_MS = 86_400_000;
const MAX_DAYS = 36_500;
const UNITS: Record<string, number> = { days: DAY_MS, hours: 3_600_000, minutes: 60_000, seconds: 1_000, ms: 1 };
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2}))?$/;

// Exact ISO-8601 only: Date.parse would accept locale-dependent forms.
function millis(fn: string, v: unknown): number {
  if (typeof v === 'number') {
    if (!Number.isInteger(v) || Number.isNaN(new Date(v).getTime())) throw new Error(`${fn}() needs epoch milliseconds as a whole number in range, not ${v}.`);
    return v;
  }
  if (typeof v !== 'string') throw new Error(`${fn}() needs a date as ISO text or epoch milliseconds, not ${kind(v)}.`);
  const m = ISO.exec(v);
  if (!m) throw new Error(`${fn}() needs a date like 2026-11-19 or 2026-11-19T08:30:00Z, not "${v.slice(0, 40)}".`);
  const [y, mo, d, h = '0', mi = '0', s = '0', frac = '0', zone] = m.slice(1);
  const parts = [Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)] as const;
  const at = Date.UTC(...parts, Math.trunc(Number(`0.${frac}`) * 1000));
  const back = new Date(at);
  if (back.getUTCFullYear() !== parts[0] || back.getUTCMonth() !== parts[1] || back.getUTCDate() !== parts[2] || back.getUTCHours() !== parts[3] || back.getUTCMinutes() !== parts[4] || back.getUTCSeconds() !== parts[5]) throw new Error(`${fn}() got a date that does not exist: "${v}".`);
  if (!zone || zone === 'Z') return at;
  const z = /^([+-])(\d{2}):?(\d{2})$/.exec(zone)!;
  return at - (z[1] === '-' ? -1 : 1) * (Number(z[2]) * 60 + Number(z[3])) * 60_000;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const pad = (n: number, w: number) => String(n).padStart(w, '0');

function format(ms: number, pattern: string): string {
  const d = new Date(ms);
  const tokens: [string, () => string][] = [
    ['YYYY', () => pad(d.getUTCFullYear(), 4)], ['SSS', () => pad(d.getUTCMilliseconds(), 3)], ['MM', () => pad(d.getUTCMonth() + 1, 2)],
    ['DD', () => pad(d.getUTCDate(), 2)], ['HH', () => pad(d.getUTCHours(), 2)], ['mm', () => pad(d.getUTCMinutes(), 2)], ['ss', () => pad(d.getUTCSeconds(), 2)],
  ];
  let out = '';
  for (let i = 0; i < pattern.length;) {
    if (pattern[i] === '[') { const end = pattern.indexOf(']', i + 1); const stop = end < 0 ? pattern.length : end; out += pattern.slice(i + 1, stop); i = stop + 1; continue; }
    const hit = tokens.find(([t]) => pattern.startsWith(t, i));
    if (hit) { out += hit[1](); i += hit[0].length; } else out += pattern[i++];
  }
  return out;
}

export const dateFunctions = (limits: ExpressionLimits): ExpressionFunction[] => [
  { name: 'now', arity: { min: 0, max: 0 }, call: (_a, b) => { b.take(1); return iso(b.now()); } },
  { name: 'date', arity: { min: 1, max: 1 }, call: ([v], b) => { b.take(1); return iso(millis('date', v)); } },
  { name: 'addDays', arity: { min: 2, max: 2 }, call: (a, b) => {
    b.take(1);
    const n = whole('addDays', a, 1);
    if (Math.abs(n) > MAX_DAYS) throw new Error(`addDays() moves at most ${MAX_DAYS} days.`);
    return iso(millis('addDays', a[0]) + n * DAY_MS);
  } },
  { name: 'format', arity: { min: 2, max: 2 }, call: (a, b) => { b.take(1); return capped(format(millis('format', a[0]), text('format', a, 1)), limits); } },
  { name: 'diff', arity: { min: 3, max: 3 }, call: (a, b) => {
    b.take(1);
    const unit = UNITS[text('diff', a, 2)];
    if (!unit) throw new Error(`diff() needs a unit of ${Object.keys(UNITS).join(', ')}.`);
    return Math.trunc((millis('diff', a[0]) - millis('diff', a[1])) / unit) + 0;
  } },
];
