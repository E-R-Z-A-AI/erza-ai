import type { CallBudget } from '../functions.ts';
import { parseRegex, RegexRefused, type Re } from './parse.ts';

type State =
  | { k: 'set'; test: (c: number) => boolean; out: number }
  | { k: 'split'; a: number; b: number }
  | { k: 'bol' | 'eol'; out: number }
  | { k: 'match' };

export interface SafeRegex { ok: true; states: number; test(text: string, budget: CallBudget): boolean }
export type RegexResult = SafeRegex | { ok: false; error: string };

// Counted before any state is built, so {n,m} nesting cannot allocate past the cap.
function size(re: Re): number {
  switch (re.t) {
    case 'set': case 'bol': case 'eol': return 1;
    case 'cat': return re.items.reduce((s, x) => s + size(x), 0);
    case 'alt': return re.items.reduce((s, x) => s + size(x), 0) + re.items.length - 1;
    case 'rep': { const extra = re.max === Infinity ? 1 : re.max - re.min; return size(re.item) * (re.min + extra) + extra; }
  }
}

function build(tree: Re): { states: State[]; start: number } {
  const states: State[] = [{ k: 'match' }];
  const push = (s: State) => states.push(s) - 1;
  const compile = (re: Re, next: number): number => {
    switch (re.t) {
      case 'set': return push({ k: 'set', test: re.test, out: next });
      case 'bol': case 'eol': return push({ k: re.t, out: next });
      case 'cat': { let at = next; for (let j = re.items.length - 1; j >= 0; j--) at = compile(re.items[j], at); return at; }
      case 'alt': { const starts = re.items.map((x) => compile(x, next)); return starts.reduceRight((b, a) => push({ k: 'split', a, b })); }
      case 'rep': {
        let at = next;
        if (re.max === Infinity) {
          const loop = push({ k: 'split', a: -1, b: next });
          (states[loop] as { a: number }).a = compile(re.item, loop);
          at = loop;
        } else for (let j = re.min; j < re.max; j++) at = push({ k: 'split', a: compile(re.item, at), b: at });
        for (let j = 0; j < re.min; j++) at = compile(re.item, at);
        return at;
      }
    }
  };
  const start = compile(tree, 0);
  return { states, start };
}

// A Thompson NFA simulation: time is len(text) × states for every pattern, so nothing can backtrack.
export function compileSafeRegex(pattern: string, limits: { chars: number; states: number }): RegexResult {
  if (pattern.length > limits.chars) return { ok: false, error: `A pattern is at most ${limits.chars} characters.` };
  let tree: Re;
  try { tree = parseRegex(pattern); } catch (e) { if (e instanceof RegexRefused) return { ok: false, error: e.message }; throw e; }
  if (size(tree) + 1 > limits.states) return { ok: false, error: `The pattern is too large; it may use at most ${limits.states} states once repeats are expanded.` };
  const { states, start } = build(tree);
  const n = states.length;
  return {
    ok: true,
    states: n,
    test(text, budget) {
      budget.take((text.length + 1) * n);
      const mark = new Int32Array(n).fill(-1);
      let gen = 0;
      const add = (list: number[], from: number, pos: number) => {
        const todo = [from];
        while (todo.length) {
          const s = todo.pop()!;
          if (mark[s] === gen) continue;
          mark[s] = gen;
          const st = states[s];
          if (st.k === 'split') todo.push(st.b, st.a);
          else if (st.k === 'bol') { if (pos === 0) todo.push(st.out); }
          else if (st.k === 'eol') { if (pos === text.length) todo.push(st.out); }
          else list.push(s);
        }
      };
      let current: number[] = [];
      for (let pos = 0; ; pos++) {
        add(current, start, pos);
        if (current.some((s) => states[s].k === 'match')) return true;
        if (pos === text.length) return false;
        const c = text.charCodeAt(pos);
        gen++;
        const next: number[] = [];
        for (const s of current) { const st = states[s]; if (st.k === 'set' && st.test(c)) add(next, st.out, pos + 1); }
        current = next;
      }
    },
  };
}
