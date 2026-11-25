import type { ExpressionFunction, ExpressionLimits } from '../functions.ts';
import { kind } from '../values.ts';
import { list, text, tooLong } from './args.ts';

type Sortable = number | string;

function compare(a: Sortable, b: Sortable): number {
  if (typeof a !== typeof b) throw new Error(`sort() compares numbers with numbers and text with text, not ${kind(a)} and ${kind(b)}.`);
  return a < b ? -1 : a > b ? 1 : 0;
}

const sortable = (v: unknown): v is Sortable => typeof v === 'number' || typeof v === 'string';

export const listFunctions = (limits: ExpressionLimits): ExpressionFunction[] => [
  { name: 'sort', arity: { min: 1, max: 3 }, call: (a, b) => {
    const items = list('sort', a, 0);
    tooLong('sort', items, limits);
    b.take(items.length * 2);
    const key = a[1] === undefined || a[1] === null ? null : text('sort', a, 1);
    const order = a[2] === undefined ? 'asc' : text('sort', a, 2);
    if (order !== 'asc' && order !== 'desc') throw new Error('sort() takes the order "asc" or "desc".');
    const sign = order === 'desc' ? -1 : 1;
    if (key === null) {
      for (const v of items) if (!sortable(v)) throw new Error(`sort() without a field sorts numbers or text, not ${kind(v)}.`);
      return [...(items as Sortable[])].sort((x, y) => sign * compare(x, y));
    }
    const valueOf = (row: unknown): Sortable | null => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`sort() by "${key}" needs a list of objects, not ${kind(row)}.`);
      const v = Object.hasOwn(row, key) ? (row as Record<string, unknown>)[key] : null;
      if (v === null || v === undefined) return null;
      if (!sortable(v)) throw new Error(`sort() by "${key}" needs numbers or text in that field, not ${kind(v)}.`);
      return v;
    };
    const keyed = items.map((row) => ({ row, v: valueOf(row) }));
    // Missing keys sort last in either order.
    return keyed.sort((x, y) => (x.v === null ? (y.v === null ? 0 : 1) : y.v === null ? -1 : sign * compare(x.v, y.v))).map((k) => k.row);
  } },
  { name: 'unique', arity: { min: 1, max: 1 }, call: (a, b) => {
    const items = list('unique', a, 0);
    b.take(items.length);
    const seen = new Map<string, unknown>();
    for (const v of items) { const k = JSON.stringify(v); if (!seen.has(k)) seen.set(k, v); }
    return [...seen.values()];
  } },
];
