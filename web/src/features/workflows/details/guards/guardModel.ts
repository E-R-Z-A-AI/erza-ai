import type { Guard, GuardRule } from '../../../../../../contracts/workflow-agent.ts';
import { tunables } from '../../../../shared/builderTunables.ts';

export type RuleKind = GuardRule['kind'];
export type Mode = Guard['mode'];
export type Side = Guard['on'];
export interface Check { mode: Mode; rules?: GuardRule[]; model?: { profileId: string; prompt?: string; threshold?: number } }
export type Lists = { allow?: string[]; deny?: string[] };
export type Field = { name: string; type: 'text' | 'number' | 'yes or no' | 'list' | 'object' };

export const MODES: { value: Mode; label: string; hint: string }[] = [
  { value: 'rules', label: 'Rules', hint: 'Fixed checks. Free and instant.' },
  { value: 'model', label: 'Model', hint: 'A cheap model judges it. Costs a little per check.' },
  { value: 'both', label: 'Both', hint: 'Rules first, then the model.' },
];

export const RULES: { kind: RuleKind; label: string; short: string; hint: string }[] = [
  { kind: 'pii', label: 'Personal data', short: 'PII', hint: 'Emails, phone numbers, ID numbers, card numbers.' },
  { kind: 'secrets', label: 'Secrets and keys', short: 'Secrets', hint: 'API keys, tokens and passwords.' },
  { kind: 'keywords', label: 'Words', short: 'Words', hint: 'Fail when any of these words appears.' },
  { kind: 'regex', label: 'A pattern', short: 'Pattern', hint: 'Fail when the text matches this regular expression.' },
  { kind: 'topics', label: 'Topics', short: 'Topics', hint: 'Topics the text may or may not be about.' },
  { kind: 'urls', label: 'Links', short: 'Links', hint: 'Websites the text may or may not link to.' },
  { kind: 'schema', label: 'Shape of the answer', short: 'JSON', hint: 'The answer must be JSON with these fields.' },
];
export const ruleInfo = (kind: RuleKind) => RULES.find((r) => r.kind === kind)!;

export const ACTIONS: Record<'block' | 'sanitize' | 'retry' | 'check', { label: string; hint: string }> = {
  block: { label: 'Block', hint: 'Stop here and report why.' },
  check: { label: 'Check only', hint: 'Pass or fail; fail goes down the fail exit.' },
  sanitize: { label: 'Sanitize', hint: 'Mask what matched and carry on.' },
  retry: { label: 'Retry', hint: 'Give the agent the reason and let it answer again once.' },
};

export const newRule = (kind: RuleKind): GuardRule => {
  if (kind === 'keywords') return { kind, value: [] };
  if (kind === 'regex') return { kind, value: '' };
  if (kind === 'topics' || kind === 'urls') return { kind, value: { deny: [] } };
  if (kind === 'schema') return { kind, value: { type: 'object', properties: {}, required: [] } };
  return { kind };
};

export const newModel = (profileId = ''): NonNullable<Check['model']> => ({ profileId, threshold: tunables().guardThreshold });

// A guard holds exactly the parts its mode names: switching the mode never leaves a rule or a model check the engine would refuse.
export function setMode<T extends Check>(c: T, mode: Mode): T {
  const { rules, model, ...rest } = c;
  const next = { ...rest, mode } as T;
  if (mode !== 'model') next.rules = rules?.length ? rules : [newRule('pii')];
  if (mode !== 'rules') next.model = model ?? newModel();
  return next;
}

export const addRule = <T extends Check>(c: T, kind: RuleKind): T => ({ ...c, rules: [...(c.rules ?? []), newRule(kind)] });
export const removeRule = <T extends Check>(c: T, i: number): T => ({ ...c, rules: (c.rules ?? []).filter((_, j) => j !== i) });
export const setRule = <T extends Check>(c: T, i: number, value: unknown): T => ({ ...c, rules: (c.rules ?? []).map((r, j) => (j === i ? { ...r, value } as GuardRule : r)) });
export const setModelPart = <T extends Check>(c: T, patch: Partial<NonNullable<Check['model']>>): T => {
  const merged = { ...(c.model ?? newModel()), ...patch };
  for (const k of Object.keys(merged) as (keyof typeof merged)[]) if (merged[k] === undefined || merged[k] === '' && k === 'prompt') delete merged[k];
  return { ...c, model: merged as NonNullable<Check['model']> };
};

export const newGuardId = (guards: { id: string }[]): string => {
  for (let i = 1; ; i++) if (!guards.some((g) => g.id === `guard${i}`)) return `guard${i}`;
};
export const newGuard = (guards: Guard[], on: Side): Guard => ({ id: newGuardId(guards), on, mode: 'rules', rules: [newRule('pii')], action: 'block' });

// An input guard cannot retry and has no answer to shape, so moving a guard to the input side drops both.
export function moveGuard(g: Guard, on: Side): Guard {
  if (on === 'output') return { ...g, on };
  const rules = (g.rules ?? []).filter((r) => r.kind !== 'schema');
  return { ...g, on, action: g.action === 'retry' ? 'block' : g.action, ...(g.mode === 'model' ? {} : { rules: rules.length ? rules : [newRule('pii')] }) };
}

export const actionsFor = (on: Side): ('block' | 'sanitize' | 'retry')[] => (on === 'input' ? ['block', 'sanitize'] : ['block', 'sanitize', 'retry']);

const wordList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
export const listsOf = (v: unknown): Lists => (v && typeof v === 'object' ? { allow: wordList((v as Lists).allow), deny: wordList((v as Lists).deny) } : {});
export const toLists = (l: Lists): Lists => ({ ...(l.allow?.length ? { allow: l.allow } : {}), ...(l.deny?.length ? { deny: l.deny } : {}) });

const JSON_TYPE: Record<Field['type'], string> = { text: 'string', number: 'number', 'yes or no': 'boolean', list: 'array', object: 'object' };
const FROM_JSON: Record<string, Field['type']> = { string: 'text', number: 'number', integer: 'number', boolean: 'yes or no', array: 'list', object: 'object' };

// A plain shape: an object with named fields. Anything richer is kept as it is and shown as custom.
export function fieldsOf(schema: unknown): Field[] | null {
  if (!schema || typeof schema !== 'object') return null;
  const s = schema as { type?: unknown; properties?: Record<string, { type?: unknown }>; required?: unknown } & Record<string, unknown>;
  if (s.type !== 'object' || Object.keys(s).some((k) => !['type', 'properties', 'required'].includes(k))) return null;
  const props = s.properties ?? {};
  const names = Object.keys(props);
  const required = wordList(s.required);
  if (names.some((n) => typeof props[n]?.type !== 'string' || !FROM_JSON[props[n].type as string] || Object.keys(props[n]).length > 1) || required.some((r) => !names.includes(r))) return null;
  return names.map((name) => ({ name, type: FROM_JSON[props[name].type as string] }));
}

export const schemaOf = (fields: Field[]): Record<string, unknown> => ({
  type: 'object', properties: Object.fromEntries(fields.map((f) => [f.name, { type: JSON_TYPE[f.type] }])), required: fields.map((f) => f.name),
});

// Why a rule would be refused, in the author's words, for the rule's own row.
export function ruleProblem(r: GuardRule): string | null {
  if (r.kind === 'keywords') return wordList(r.value).length ? null : 'Add at least one word.';
  if (r.kind === 'regex') {
    if (typeof r.value !== 'string' || !r.value) return 'Write a pattern.';
    try { new RegExp(r.value, 'iu'); return null; } catch (e) { return e instanceof Error ? e.message : 'This is not a valid pattern.'; }
  }
  if (r.kind === 'topics' || r.kind === 'urls') { const l = listsOf(r.value); return l.allow?.length || l.deny?.length ? null : 'Name what is allowed, what is not, or both.'; }
  if (r.kind === 'schema') { const f = fieldsOf(r.value); return f === null || f.length ? null : 'Add at least one field.'; }
  return null;
}

export function summary(guards: { on: Side; mode: Mode; rules?: GuardRule[] }[]): string {
  const part = (on: Side) => {
    const names = guards.filter((g) => g.on === on).flatMap((g) => [...(g.rules ?? []).map((r) => ruleInfo(r.kind).short), ...(g.mode === 'rules' ? [] : ['Model'])]);
    return names.length ? `${on === 'input' ? 'in' : 'out'}: ${[...new Set(names)].join(', ')}` : '';
  };
  return [part('input'), part('output')].filter(Boolean).join(' · ') || 'None';
}
