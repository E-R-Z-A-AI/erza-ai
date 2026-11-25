import { reviewPlaceholder } from '../../workflows/index.ts';
import type { ExprScope } from '../expression/emit.ts';
import { asCel, asText, translateValue, type Compile } from '../expression/translate.ts';
import { credentialOf } from '../mapping/credentials.ts';
import { NotMapped, type TranslateContext } from '../mapping/types.ts';
import type { AiConnection } from '../source/graph.ts';
import type { ExternalNode } from '../source/schema.ts';
import { DataMap } from './data.ts';

export interface ContextDeps {
  data: DataMap;
  steps: ReadonlySet<string>;
  sub: (parent: string, kind: AiConnection) => ExternalNode[];
  compile: Compile;
  has: (type: string) => boolean;
  actions: (service: string) => readonly string[] | null;
  limits: { exprChars: number; exprDepth: number; codeLevel: number };
  paths: ReadonlyMap<string, readonly string[]>;
  answerKey: string | null;
}

// One step's view of the conversion; notes and marked places it makes are collected for the report.
export function contextFor(name: string, index: number, id: string, key: string, d: ContextDeps): { cx: TranslateContext; notes: string[]; marked: () => boolean } {
  const notes: string[] = [];
  let marked = false;
  const scope: ExprScope = { current: () => d.data.into(name), named: (other) => (d.steps.has(other) ? d.data.of(other) : { problem: `it reads "${other}", which is not a step of this workflow` }) };
  const limits = { chars: d.limits.exprChars, depth: d.limits.exprDepth };
  const todo = (reason: string) => { marked = true; notes.push(`marked todo.n${index}: ${reason}`); return reviewPlaceholder(index); };
  const value = (raw: unknown) => translateValue(raw, scope, limits, d.compile);
  const cel = (raw: unknown, at: string) => { const t = value(raw); return t.kind === 'fail' ? todo(`${at} not converted, ${t.reason}`) : asCel(t); };
  const cx: TranslateContext = {
    id, key, name, codeLevel: d.limits.codeLevel, paths: d.paths, answerKey: d.answerKey,
    inputPath: DataMap.codePath(d.data.into(name)),
    value, cel, todo,
    expression: (raw, at) => ({ lang: 'cel', src: cel(raw, at) }),
    text: (raw, at) => {
      const t = value(raw);
      if (t.kind === 'fail') return `{{ ${todo(`${at} not converted, ${t.reason}`)} }}`;
      return asText(t) ?? `{{ ${todo(`${at} translates to an expression that cannot sit inside text`)} }}`;
    },
    input: () => { const ref = d.data.into(name); if ('problem' in ref) throw new NotMapped(ref.problem); return ref.path; },
    credential: (type) => credentialOf(type, id),
    sub: (kind) => d.sub(name, kind),
    has: d.has,
    actions: d.actions,
  };
  return { cx, notes, marked: () => marked };
}
