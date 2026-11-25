import type { ExpressionFunction } from '../functions.ts';
import { list, num, numbers, whole } from './args.ts';

const MAX_DIGITS = 15;

// Half away from zero, by decimal exponent so 1.005 rounds to 1.01.
function round(n: number, digits: number): number {
  const abs = Math.abs(n);
  const scaled = String(abs).includes('e') ? Math.round(abs * 10 ** digits) / 10 ** digits : Number(`${Math.round(Number(`${abs}e${digits}`))}e-${digits}`);
  return (n < 0 ? -scaled : scaled) + 0;
}

function extreme(fn: 'min' | 'max', a: unknown[]): number {
  const items = a.length === 1 ? numbers(fn, list(fn, a, 0)) : [num(fn, a, 0), num(fn, a, 1)];
  if (!items.length) throw new Error(`${fn}() needs at least one number; the list is empty.`);
  return fn === 'min' ? Math.min(...items) : Math.max(...items);
}

export const mathFunctions = (): ExpressionFunction[] => [
  { name: 'round', arity: { min: 1, max: 2 }, call: (a, b) => {
    b.take(1);
    const digits = a[1] === undefined ? 0 : whole('round', a, 1);
    if (digits < 0 || digits > MAX_DIGITS) throw new Error(`round() keeps 0 to ${MAX_DIGITS} digits.`);
    return round(num('round', a, 0), digits);
  } },
  { name: 'min', arity: { min: 1, max: 2 }, call: (a, b) => { b.take(a.length === 1 && Array.isArray(a[0]) ? a[0].length : 1); return extreme('min', a); } },
  { name: 'max', arity: { min: 1, max: 2 }, call: (a, b) => { b.take(a.length === 1 && Array.isArray(a[0]) ? a[0].length : 1); return extreme('max', a); } },
  { name: 'sum', arity: { min: 1, max: 1 }, call: (a, b) => { const items = numbers('sum', list('sum', a, 0)); b.take(items.length); return items.reduce((s, v) => s + v, 0); } },
];
