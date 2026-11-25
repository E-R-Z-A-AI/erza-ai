import type { Compiled, ExpressionLanguage } from '../expression/port.ts';
import type { RunRow } from './run-store.ts';
import type { Vars } from './graph.ts';

// Router conditions and data.set values go through ERZA's expression language, compiled once per source.
export function evaluatorFor(lang: ExpressionLanguage, steps: number): (run: RunRow, vars: Pick<Vars, 'values'>) => (expression: { lang: string; src: string }, extra?: Record<string, unknown>) => unknown {
  const cache = new Map<string, Compiled>();
  return (run, vars) => (expression, extra) => {
    let compiled = cache.get(expression.src);
    if (!compiled) {
      const result = lang.compile(expression.src);
      if (!result.ok) throw new Error(`The expression does not read: ${result.error}`);
      compiled = result.compiled;
      cache.set(expression.src, compiled);
    }
    return compiled.evaluate({ state: vars.values, inputs: run.input, ...extra }, steps);
  };
}
