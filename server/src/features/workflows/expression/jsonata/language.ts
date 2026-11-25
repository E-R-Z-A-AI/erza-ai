import jsonata from 'jsonata';
import { type TransformCompiled, type TransformCompileResult, type TransformLanguage, type TransformLimits } from '../port.ts';
import { ALLOWED_FUNCTIONS, DENIED_FIELDS } from './allow.ts';
import type { TransformPool } from './pool.ts';

type AstNode = { type?: string; value?: unknown; [key: string]: unknown };

const walk = (node: unknown, visit: (n: AstNode) => void): void => {
  if (Array.isArray(node)) { node.forEach((n) => walk(n, visit)); return; }
  if (!node || typeof node !== 'object') return;
  visit(node as AstNode);
  for (const v of Object.values(node)) walk(v, visit);
};

// Every $name must be bound in the source, the input ($, $$) or an allowed function: a value can never call $eval.
function denied(ast: unknown): string | null {
  const local = new Set<string>();
  walk(ast, (n) => {
    if (n.type === 'bind' && (n.lhs as AstNode | undefined)?.type === 'variable') local.add(String((n.lhs as AstNode).value));
    if (n.type === 'lambda') for (const a of (n.arguments as AstNode[] | undefined) ?? []) local.add(String(a.value));
    for (const k of ['focus', 'index']) if (typeof n[k] === 'string') local.add(n[k] as string);
  });
  let why: string | null = null;
  walk(ast, (n) => {
    if (why) return;
    if (n.type === 'variable' && typeof n.value === 'string' && n.value !== '' && n.value !== '$' && !local.has(n.value) && !ALLOWED_FUNCTIONS.has(n.value)) why = `The function $${n.value} is not available in a transform.`;
    if (n.type === 'name' && typeof n.value === 'string' && DENIED_FIELDS.has(n.value)) why = `The field "${n.value}" cannot be read in a transform.`;
  });
  return why;
}

// Best effort: the first field after state or inputs at the start of a top-level path.
function readsOf(ast: unknown): string[] {
  const out = new Set<string>();
  const top = ast as AstNode;
  const paths = top.type === 'block' ? ((top.expressions as AstNode[]) ?? []) : [top];
  for (const p of paths) {
    const steps = (p.type === 'path' ? (p.steps as AstNode[]) : []) ?? [];
    const [first, second, third] = steps;
    const root = first?.type === 'variable' && first.value === '$' ? second : first;
    const field = root === first ? second : third;
    if (root?.type === 'name' && (root.value === 'state' || root.value === 'inputs') && field?.type === 'name') out.add(`${root.value}.${String(field.value)}`);
  }
  return [...out].sort();
}

export function jsonataLanguage(limits: TransformLimits, pool: TransformPool, cacheSize: number): TransformLanguage {
  const cache = new Map<string, TransformCompiled>();
  return {
    id: 'jsonata',
    compile(source: string): TransformCompileResult {
      const held = cache.get(source);
      if (held) return { ok: true, compiled: held };
      if (source.length > limits.chars) return { ok: false, error: `A transform is at most ${limits.chars} characters.`, at: limits.chars };
      let ast: unknown;
      try { ast = jsonata(source).ast(); } catch (e) { const err = e as { message?: string; position?: number }; return { ok: false, error: err.message ?? 'The transform does not read.', at: Math.max(0, (err.position ?? 1) - 1) }; }
      const why = denied(ast);
      if (why) return { ok: false, error: why, at: 0 };
      const compiled: TransformCompiled = { reads: readsOf(ast), evaluate: (input, signal) => pool.run({ src: source, input }, limits, signal) };
      if (cache.size >= cacheSize) cache.delete(cache.keys().next().value!);
      cache.set(source, compiled);
      return { ok: true, compiled };
    },
    close: () => pool.close(),
  };
}
