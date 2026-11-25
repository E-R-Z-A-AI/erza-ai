import type { ExpressionFunction } from '../functions.ts';
import { kind, same, show } from '../values.ts';
import { text } from './args.ts';

const one = (name: string, call: ExpressionFunction['call']): ExpressionFunction => ({ name, arity: { min: 1, max: 1 }, call });
const two = (name: string, call: ExpressionFunction['call']): ExpressionFunction => ({ name, arity: { min: 2, max: 2 }, call });

export const CORE: readonly ExpressionFunction[] = [
  one('size', ([v]) => { if (typeof v === 'string' || Array.isArray(v)) return v.length; if (v && typeof v === 'object') return Object.keys(v).length; throw new Error(`size() needs text, a list or an object, not ${kind(v)}.`); }),
  two('contains', (a) => (Array.isArray(a[0]) ? a[0].some((x) => same(x, a[1])) : text('contains', a, 0).includes(text('contains', a, 1)))),
  two('startsWith', (a) => text('startsWith', a, 0).startsWith(text('startsWith', a, 1))),
  two('endsWith', (a) => text('endsWith', a, 0).endsWith(text('endsWith', a, 1))),
  one('lower', (a) => text('lower', a, 0).toLowerCase()),
  one('upper', (a) => text('upper', a, 0).toUpperCase()),
  one('trim', (a) => text('trim', a, 0).trim()),
  one('string', ([v]) => show(v)),
  one('int', ([v]) => {
    const n = typeof v === 'number' ? Math.trunc(v) : typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Math.trunc(Number(v)) : NaN;
    if (Number.isNaN(n)) throw new Error(`int() needs a number or text holding one, not ${kind(v)}.`);
    return n;
  }),
  two('split', (a) => text('split', a, 0).split(text('split', a, 1))),
  { name: 'join', arity: { min: 1, max: 2 }, call: (a) => { if (!Array.isArray(a[0])) throw new Error(`join() needs a list, not ${kind(a[0])}.`); return a[0].map(show).join(a[1] === undefined ? '' : text('join', a, 1)); } },
];
