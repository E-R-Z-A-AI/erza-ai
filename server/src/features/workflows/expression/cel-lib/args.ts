import { kind } from '../values.ts';
import type { ExpressionLimits } from '../functions.ts';

export const text = (fn: string, args: unknown[], i: number): string => { if (typeof args[i] !== 'string') throw new Error(`${fn}() needs text, not ${kind(args[i])}.`); return args[i] as string; };
export const num = (fn: string, args: unknown[], i: number): number => { const v = args[i]; if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${fn}() needs a number, not ${kind(v)}.`); return v; };
export const whole = (fn: string, args: unknown[], i: number): number => { const v = num(fn, args, i); if (!Number.isInteger(v)) throw new Error(`${fn}() needs a whole number, not ${v}.`); return v; };
export const list = (fn: string, args: unknown[], i: number): unknown[] => { if (!Array.isArray(args[i])) throw new Error(`${fn}() needs a list, not ${kind(args[i])}.`); return args[i] as unknown[]; };
export const numbers = (fn: string, items: unknown[]): number[] => items.map((v) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${fn}() needs a list of numbers; it holds ${kind(v)}.`); return v; });

export function capped<T>(value: T, limits: ExpressionLimits): T {
  if (typeof value === 'string' && value.length > limits.valueChars) throw new Error(`The result is longer than ${limits.valueChars} characters.`);
  if (Array.isArray(value) && value.length > limits.listItems) throw new Error(`The result has more than ${limits.listItems} items.`);
  return value;
}

export const tooLong = (fn: string, items: unknown[], limits: ExpressionLimits): void => { if (items.length > limits.listItems) throw new Error(`${fn}() takes at most ${limits.listItems} items; this list has ${items.length}.`); };
