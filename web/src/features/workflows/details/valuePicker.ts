import type { UpstreamValue } from '../model.ts';

export interface RunData { input: unknown; values: Record<string, unknown> }
export interface PickValue { ref: string; name: string; kind: 'state' | 'input'; type: string; from: string | null; sample: unknown }
export type Preview = { kind: 'value'; value: unknown } | { kind: 'none'; why: string };

const field = (root: unknown, key: string): unknown => (root !== null && typeof root === 'object' ? (root as Record<string, unknown>)[key] : undefined);

// What an expression in this step can read: the values earlier steps keep, then what the run was started with, each with its value from the last run when there is one.
export function pickable(upstream: UpstreamValue[], inputs: Record<string, { type?: string }>, run: RunData | null): PickValue[] {
  return [
    ...upstream.map((u): PickValue => ({ ref: `state.${u.key}`, name: u.key, kind: 'state', type: u.type, from: u.from, sample: run ? u.key.split('.').reduce<unknown>(field, run.values) : undefined })),
    ...Object.entries(inputs).map(([k, s]): PickValue => ({ ref: `inputs.${k}`, name: k, kind: 'input', type: s.type === 'number' || s.type === 'integer' ? 'number' : s.type === 'boolean' ? 'boolean' : 'text', from: null, sample: run ? field(run.input, k) : undefined })),
  ];
}

const PATH = /^(state|inputs)((?:\.[A-Za-z_]\w*)+)$/;
const NONE = 'Run the test to see the value here.';

function term(raw: string, run: RunData | null): Preview {
  const t = raw.trim();
  const path = PATH.exec(t);
  if (path) {
    if (!run) return { kind: 'none', why: NONE };
    const root = path[1] === 'state' ? run.values : run.input;
    const value = path[2].slice(1).split('.').reduce<unknown>(field, root);
    return value === undefined ? { kind: 'none', why: 'The last run has no value for this.' } : { kind: 'value', value };
  }
  if (/^(".*"|'.*')$/s.test(t)) { try { return { kind: 'value', value: JSON.parse(t.startsWith("'") ? JSON.stringify(t.slice(1, -1)) : t) as unknown }; } catch { /* not a literal */ } }
  if (t === 'true' || t === 'false' || t === 'null') return { kind: 'value', value: t === 'null' ? null : t === 'true' };
  if (t !== '' && Number.isFinite(Number(t))) return { kind: 'value', value: Number(t) };
  return { kind: 'none', why: 'Only a single value or text joined with + can be previewed here; the run works out the rest.' };
}

// Splits on a + outside quotes.
const terms = (src: string): string[] => {
  const out: string[] = [];
  let quote = '';
  let at = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '+') { out.push(src.slice(at, i)); at = i + 1; }
  }
  return [...out, src.slice(at)];
};

export function preview(src: string, run: RunData | null): Preview {
  if (!src.trim()) return { kind: 'none', why: 'Nothing written yet.' };
  const parts = terms(src).map((t) => term(t, run));
  const bad = parts.find((p) => p.kind === 'none');
  if (bad) return bad;
  const values = parts.map((p) => (p as { value: unknown }).value);
  if (values.length === 1) return { kind: 'value', value: values[0] };
  if (values.every((v) => typeof v === 'number')) return { kind: 'value', value: (values as number[]).reduce((a, b) => a + b, 0) };
  return { kind: 'value', value: values.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join('') };
}

export const show = (value: unknown, max: number): string => {
  const text = typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? String(value));
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

// Puts text where the caret or selection is.
export const insertAt = (current: string, from: number, to: number, text: string): { next: string; caret: number } => ({ next: current.slice(0, from) + text + current.slice(to), caret: from + text.length });

const EMPTY_LITERAL = /^\s*(""|'')?\s*$/;

// Puts a value into an expression: it replaces an empty literal, and is joined with + to any text beside it.
export const insertValue = (current: string, from: number, to: number, ref: string): { next: string; caret: number } => {
  if (EMPTY_LITERAL.test(current)) return { next: ref, caret: ref.length };
  const before = current.slice(0, from);
  const after = current.slice(to);
  const lead = before.trim() !== '' && !/[+(]\s*$/.test(before) ? (/\s$/.test(before) ? '+ ' : ' + ') : '';
  const trail = after.trim() !== '' && !/^\s*[+)]/.test(after) ? (/^\s/.test(after) ? ' +' : ' + ') : '';
  return { next: before + lead + ref + trail + after, caret: before.length + lead.length + ref.length };
};
