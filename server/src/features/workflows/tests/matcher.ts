import type { TestCheck } from '../../../../../contracts/workflow-tests.ts';
import type { ExpressionLanguage } from '../expression/port.ts';
import { canonical } from '../store.ts';

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const at = (values: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), values);

export interface Ground { values: Record<string, unknown>; input: unknown; lang: ExpressionLanguage; steps: number }

export function failure(check: TestCheck, g: Ground): string | null {
  if (check.kind === 'cel') {
    const compiled = g.lang.compile(check.src);
    if (!compiled.ok) return `the expression does not read: ${compiled.error}`;
    try {
      return compiled.compiled.evaluate({ state: g.values, inputs: g.input }, g.steps) === true ? null : `"${check.src}" was not true`;
    } catch (e) { return `"${check.src}" failed: ${e instanceof Error ? e.message : String(e)}`; }
  }
  const got = at(g.values, check.key);
  if (check.kind === 'equals') return same(got, check.value) ? null : `state "${check.key}" is ${canonical(got)}, expected ${canonical(check.value)}`;
  const holds = typeof got === 'string' ? typeof check.value === 'string' && got.includes(check.value) : Array.isArray(got) && got.some((x) => same(x, check.value));
  return holds ? null : `state "${check.key}" does not contain ${canonical(check.value)}`;
}
