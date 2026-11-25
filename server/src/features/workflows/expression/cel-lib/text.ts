import type { CallBudget, ExpressionFunction, ExpressionLimits } from '../functions.ts';
import { kind } from '../values.ts';
import { compileSafeRegex, type SafeRegex } from '../safe-regex/index.ts';
import { capped, text, whole } from './args.ts';

// One cache per evaluation: the budget object lives exactly as long as one evaluation.
const compiledFor = new WeakMap<CallBudget, Map<string, SafeRegex>>();

function regexFor(pattern: string, budget: CallBudget, limits: ExpressionLimits): SafeRegex {
  let cache = compiledFor.get(budget);
  if (!cache) { cache = new Map(); compiledFor.set(budget, cache); }
  let found = cache.get(pattern);
  if (!found) {
    const r = compileSafeRegex(pattern, { chars: limits.regexChars, states: limits.regexStates });
    if (!r.ok) throw new Error(`matches(): ${r.error}`);
    found = r;
    cache.set(pattern, found);
  }
  return found;
}

export const textFunctions = (limits: ExpressionLimits): ExpressionFunction[] => [
  { name: 'replace', arity: { min: 3, max: 3 }, call: (a, b) => {
    const [s, from, to] = [text('replace', a, 0), text('replace', a, 1), text('replace', a, 2)];
    if (!from) throw new Error('replace() needs text to find; it is empty.');
    b.take(s.length);
    const count = s.split(from).length - 1;
    if (s.length + count * (to.length - from.length) > limits.valueChars) throw new Error(`replace() would make text longer than ${limits.valueChars} characters.`);
    return s.replaceAll(from, () => to);
  } },
  { name: 'slice', arity: { min: 2, max: 3 }, call: (a, b) => {
    const x = a[0];
    if (typeof x !== 'string' && !Array.isArray(x)) throw new Error(`slice() needs text or a list, not ${kind(x)}.`);
    const out = x.slice(whole('slice', a, 1), a[2] === undefined ? undefined : whole('slice', a, 2));
    b.take(out.length);
    return out;
  } },
  { name: 'matches', arity: { min: 2, max: 2 }, call: (a, b) => regexFor(text('matches', a, 1), b, limits).test(text('matches', a, 0), b) },
  { name: 'padStart', arity: { min: 2, max: 3 }, call: (a, b) => {
    const s = text('padStart', a, 0);
    const width = whole('padStart', a, 1);
    if (width > limits.valueChars) throw new Error(`padStart() pads to at most ${limits.valueChars} characters.`);
    b.take(Math.max(width, 1));
    return capped(s.padStart(width, a[2] === undefined ? ' ' : text('padStart', a, 2)), limits);
  } },
];
