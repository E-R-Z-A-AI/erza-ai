import type { AnswerFormat } from '../../../../../../contracts/workflow-agent.ts';

export type FieldKind = 'text' | 'number' | 'yes_no' | 'list' | 'choice';
export interface AnswerField { name: string; kind: FieldKind; options?: string[] }

export const FIELD_KINDS: { value: FieldKind; label: string }[] = [
  { value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'yes_no', label: 'Yes or no' }, { value: 'list', label: 'List of text' }, { value: 'choice', label: 'One of these' },
];

export const PRESETS: { id: string; label: string; fields: AnswerField[] }[] = [
  { id: 'verdict', label: 'Verdict', fields: [{ name: 'decision', kind: 'choice', options: ['approve', 'reject'] }, { name: 'reason', kind: 'text' }] },
  { id: 'yes_no', label: 'Yes or no', fields: [{ name: 'answer', kind: 'yes_no' }, { name: 'reason', kind: 'text' }] },
  { id: 'score', label: 'Score', fields: [{ name: 'score', kind: 'number' }, { name: 'reason', kind: 'text' }] },
  { id: 'extract', label: 'Facts', fields: [{ name: 'title', kind: 'text' }, { name: 'items', kind: 'list' }] },
];

export const FIELD_NAME = /^[A-Za-z_]\w{0,39}$/;

const SCHEMA_OF: Record<FieldKind, (f: AnswerField) => Record<string, unknown>> = {
  text: () => ({ type: 'string' }), number: () => ({ type: 'number' }), yes_no: () => ({ type: 'boolean' }),
  list: () => ({ type: 'array', items: { type: 'string' } }), choice: (f) => ({ enum: f.options?.length ? f.options : ['option'] }),
};

export const schemaOf = (fields: AnswerField[]): Record<string, unknown> => ({
  type: 'object', properties: Object.fromEntries(fields.map((f) => [f.name, SCHEMA_OF[f.kind](f)])), required: fields.map((f) => f.name), additionalProperties: false,
});

const kindOf = (p: Record<string, unknown>): AnswerField | null => {
  if (Array.isArray(p.enum) && p.enum.every((o) => typeof o === 'string')) return { name: '', kind: 'choice', options: p.enum as string[] };
  if (p.type === 'string') return { name: '', kind: 'text' };
  if (p.type === 'number' || p.type === 'integer') return { name: '', kind: 'number' };
  if (p.type === 'boolean') return { name: '', kind: 'yes_no' };
  if (p.type === 'array' && (p.items as { type?: unknown } | undefined)?.type === 'string') return { name: '', kind: 'list' };
  return null;
};

// The simple fields a schema holds, or null when it says more than this editor can show (nested objects, patterns).
export function fieldsOf(schema: Record<string, unknown>): AnswerField[] | null {
  const props = schema.properties;
  if (!props || typeof props !== 'object') return null;
  const out: AnswerField[] = [];
  for (const [name, p] of Object.entries(props as Record<string, Record<string, unknown>>)) {
    const k = kindOf(p ?? {});
    if (!k) return null;
    out.push({ ...k, name });
  }
  return JSON.stringify(schemaOf(out)) === JSON.stringify(schema) ? out : null;
}

export const structured = (fields: AnswerField[]): AnswerFormat => ({ kind: 'structured', schema: schemaOf(fields) });
