import fs from 'node:fs';

export const QUESTION_KINDS = ['status', 'recall', 'cross-project', 'reasoning'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
export interface RouteRule { kind: QuestionKind; patterns: RegExp[] }
export interface Routed { kind: QuestionKind; by: 'rule' | 'model'; needsModel: boolean }

// A status or cross-project question is answered from ERZA's own records; recall and reasoning need a model to write.
export const NEEDS_MODEL: Record<QuestionKind, boolean> = { status: false, 'cross-project': false, recall: true, reasoning: true };

// Rules are tried in file order and the first match wins; a bad file is refused, never half-used.
export function loadRouteRules(file: string): RouteRule[] {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  if (!Array.isArray(raw)) throw new Error(`${file} must hold a list of rules.`);
  return raw.map((r, i) => {
    const rule = r as { kind?: unknown; patterns?: unknown };
    if (!QUESTION_KINDS.includes(rule.kind as QuestionKind)) throw new Error(`${file}: rule ${i + 1} has kind ${String(rule.kind)}; it takes ${QUESTION_KINDS.join(', ')}.`);
    if (!Array.isArray(rule.patterns) || !rule.patterns.every((p) => typeof p === 'string')) throw new Error(`${file}: rule ${i + 1} needs a list of patterns.`);
    return { kind: rule.kind as QuestionKind, patterns: (rule.patterns as string[]).map((p) => new RegExp(p, 'iu')) };
  });
}

// null: no rule matched, so the question is ambiguous and the model is asked to classify it.
export function routeQuestion(text: string, rules: readonly RouteRule[]): Routed | null {
  const rule = rules.find((r) => r.patterns.some((p) => p.test(text)));
  return rule ? { kind: rule.kind, by: 'rule', needsModel: NEEDS_MODEL[rule.kind] } : null;
}
