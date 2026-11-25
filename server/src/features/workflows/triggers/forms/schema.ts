export type FormField =
  | { type: 'string'; title?: string; description?: string; maxLength?: number; enum?: string[]; format?: 'email' | 'date' | 'textarea'; default?: string }
  | { type: 'number' | 'integer'; title?: string; description?: string; minimum?: number; maximum?: number; default?: number }
  | { type: 'boolean'; title?: string; description?: string; default?: boolean };

export interface FormShape { fields: [string, FormField][]; required: string[] }

const NAME = /^[A-Za-z_][\w]{0,63}$/;
const COMMON = ['type', 'title', 'description', 'default'];
const ALLOWED: Record<FormField['type'], string[]> = {
  string: [...COMMON, 'maxLength', 'enum', 'format'],
  number: [...COMMON, 'minimum', 'maximum'],
  integer: [...COMMON, 'minimum', 'maximum'],
  boolean: COMMON,
};
const FORMATS = ['email', 'date', 'textarea'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown) => v === undefined || typeof v === 'string';
const num = (v: unknown) => v === undefined || (typeof v === 'number' && Number.isFinite(v));

function fieldProblem(name: string, f: Record<string, unknown>): string | null {
  const type = f.type as FormField['type'];
  if (!(type in ALLOWED)) return `The form field "${name}" has type ${JSON.stringify(f.type)}; a form takes text, number, integer or yes/no fields.`;
  const extra = Object.keys(f).filter((k) => !ALLOWED[type].includes(k));
  if (extra.length) return `The form field "${name}" uses ${extra.join(', ')}, which a form cannot show.`;
  if (!text(f.title) || !text(f.description)) return `The form field "${name}" needs a text title and description.`;
  if (type === 'string') {
    if (f.maxLength !== undefined && !(Number.isInteger(f.maxLength) && (f.maxLength as number) > 0)) return `The form field "${name}" needs a whole maxLength above 0.`;
    if (f.enum !== undefined && !(Array.isArray(f.enum) && f.enum.length > 0 && f.enum.every((e) => typeof e === 'string'))) return `The form field "${name}" needs its choices as a list of text.`;
    if (f.format !== undefined && !FORMATS.includes(f.format as string)) return `The form field "${name}" has format ${JSON.stringify(f.format)}; a form takes email, date or textarea.`;
    if (!text(f.default)) return `The form field "${name}" needs a text default.`;
  }
  if ((type === 'number' || type === 'integer') && !(num(f.minimum) && num(f.maximum) && num(f.default))) return `The form field "${name}" needs numbers for its minimum, maximum and default.`;
  if (type === 'boolean' && f.default !== undefined && typeof f.default !== 'boolean') return `The form field "${name}" needs true or false as its default.`;
  return null;
}

// The supported subset of JSON Schema; anything outside it is named, never dropped.
export function formFields(schema: unknown, maxFields: number): FormShape | { problem: string } {
  if (!isObject(schema) || (schema.type !== undefined && schema.type !== 'object')) return { problem: 'A form is built from an object schema of fields.' };
  const props = schema.properties ?? {};
  if (!isObject(props)) return { problem: 'A form is built from an object schema of fields.' };
  const entries = Object.entries(props);
  if (entries.length > maxFields) return { problem: `A form may have at most ${maxFields} fields (ACC_FORM_MAX_FIELDS); this one has ${entries.length}.` };
  const fields: [string, FormField][] = [];
  for (const [name, f] of entries) {
    if (!NAME.test(name)) return { problem: `The form field name "${name.slice(0, 64)}" must be letters, digits and underscores.` };
    if (!isObject(f)) return { problem: `The form field "${name}" must be a schema object.` };
    const problem = fieldProblem(name, f);
    if (problem) return { problem };
    fields.push([name, f as FormField]);
  }
  const required = Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === 'string') : [];
  const unknown = required.find((r) => !(r in props));
  if (unknown) return { problem: `The form requires "${unknown}", which is not one of its fields.` };
  return { fields, required };
}

function readOne(f: FormField, raw: string | null, required: boolean, fieldChars: number): { value?: unknown; error?: string } {
  if (f.type === 'boolean') return { value: raw !== null };
  const given = (raw ?? '').trim();
  if (!given) return required ? { error: 'Fill this in.' } : {};
  if (given.length > fieldChars || (f.type === 'string' && f.maxLength !== undefined && given.length > f.maxLength)) return { error: `Keep this to ${Math.min(fieldChars, f.type === 'string' ? (f.maxLength ?? fieldChars) : fieldChars)} characters.` };
  if (f.type === 'string') {
    if (f.enum && !f.enum.includes(given)) return { error: 'Choose one of the options.' };
    if (f.format === 'email' && !EMAIL.test(given)) return { error: 'Enter an email address.' };
    if (f.format === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(given) || Number.isNaN(Date.parse(`${given}T00:00:00Z`)))) return { error: 'Enter a date.' };
    return { value: given };
  }
  if (!(f.type === 'integer' ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/).test(given)) return { error: f.type === 'integer' ? 'Enter a whole number.' : 'Enter a number.' };
  const n = Number(given);
  if ((f.minimum !== undefined && n < f.minimum) || (f.maximum !== undefined && n > f.maximum)) return { error: `Enter a number${f.minimum !== undefined ? ` from ${f.minimum}` : ''}${f.maximum !== undefined ? ` up to ${f.maximum}` : ''}.` };
  return { value: n };
}

// Checked again on the server whatever the browser did: unknown keys are dropped, numbers parsed strictly.
export function readSubmission(shape: FormShape, raw: URLSearchParams, caps: { fieldChars: number }): { values: Record<string, unknown> } | { errors: Record<string, string> } {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const [name, f] of shape.fields) {
    const got = readOne(f, raw.get(name), shape.required.includes(name), caps.fieldChars);
    if (got.error) errors[name] = got.error;
    else if (got.value !== undefined) values[name] = got.value;
  }
  return Object.keys(errors).length ? { errors } : { values };
}
