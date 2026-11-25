import { randomUUID } from 'node:crypto';
import type { InputSchema, ServiceAction } from './definition.ts';

type Values = Record<string, unknown>;
const WHOLE = /^\{([A-Za-z_][\w-]*)\}$/;
const PART = /\{([A-Za-z_][\w-]*)\}/g;
const PATH_PART = /\{(\+?)([A-Za-z_][\w-]*)\}/g;
const flat = (v: unknown): string => (Array.isArray(v) ? v.map(flat).join(',') : typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const header = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v.replace(/[\r\n]/g, ' ') : `=?UTF-8?B?${Buffer.from(v.replace(/[\r\n]/g, ' ')).toString('base64')}?=`);

function mime(parts: Values): string {
  const lines = [`To: ${header(String(parts.to ?? ''))}`, ...(parts.cc ? [`Cc: ${header(String(parts.cc))}`] : []), `Subject: ${header(String(parts.subject ?? ''))}`, ...(parts.inReplyTo ? [`In-Reply-To: ${header(String(parts.inReplyTo))}`, `References: ${header(String(parts.inReplyTo))}`] : []), 'MIME-Version: 1.0', 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64'];
  return b64url(`${lines.join('\r\n')}\r\n\r\n${Buffer.from(String(parts.body ?? '')).toString('base64')}`);
}

// A string that is exactly {name} becomes the value itself, so numbers, lists and objects keep their type; a missing value drops the key.
export function render(template: unknown, values: Values, encode = false): unknown {
  if (typeof template === 'string') {
    const whole = WHOLE.exec(template);
    if (whole) return values[whole[1]];
    return template.replace(PART, (_, k: string) => { const v = values[k]; return v === undefined ? '' : encode ? encodeURIComponent(flat(v)) : flat(v); });
  }
  if (Array.isArray(template)) return template.map((t) => render(t, values, encode)).filter((v) => v !== undefined);
  if (template && typeof template === 'object') {
    const o = template as Record<string, unknown>;
    if ('$mime' in o) return mime(render(o.$mime, values) as Values);
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, render(v, values, encode)] as const).filter(([, v]) => v !== undefined));
  }
  return template;
}

export interface BuiltRequest { method: string; url: string; headers: Record<string, string>; body: string | undefined }
// What is sent: a built request, or one whose body became a file's bytes or a multipart form.
export type SendRequest = Omit<BuiltRequest, 'body'> & { body: string | Uint8Array<ArrayBuffer> | FormData | undefined };

function form(v: unknown, prefix = ''): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => form(x, `${prefix}[${i}]`));
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => form(x, prefix ? `${prefix}[${k}]` : k));
  return v === undefined || v === null ? [] : [`${encodeURIComponent(prefix)}=${encodeURIComponent(String(v))}`.replace(/%20/g, '+')];
}

// {"$raw": "{text}"} sends the text as it is; {"$related": [{type, body}]} sends a multipart/related upload; anything else follows bodyFormat (json by default, form with nested a[b]= keys, or text).
function bodyOf(template: unknown, input: Values, format: ServiceAction['bodyFormat']): { body: string | undefined; contentType: string } {
  if (template === undefined) return { body: undefined, contentType: 'application/json' };
  const only = (k: string) => template && typeof template === 'object' && !Array.isArray(template) && Object.keys(template).length === 1 && k in template ? (template as Values)[k] : undefined;
  const raw = only('$raw');
  if (raw !== undefined) return { body: flat(render(raw, input) ?? ''), contentType: 'text/plain' };
  const related = only('$related');
  if (Array.isArray(related)) {
    const boundary = `erza-${randomUUID()}`;
    const CRLF = String.fromCharCode(13, 10);
    const parts = (related as { type: string; body: unknown }[]).map((p) => {
      const value = render(p.body, input);
      return `--${boundary}${CRLF}Content-Type: ${p.type}${CRLF}${CRLF}${typeof value === 'string' ? value : JSON.stringify(value)}${CRLF}`;
    });
    return { body: `${parts.join('')}--${boundary}--`, contentType: `multipart/related; boundary=${boundary}` };
  }
  const rendered = render(template, input);
  if (format === 'form') return { body: form(rendered).join('&'), contentType: 'application/x-www-form-urlencoded' };
  if (format === 'text') return { body: String(rendered), contentType: 'text/plain; charset=utf-8' };
  return { body: JSON.stringify(rendered), contentType: 'application/json' };
}

export const baseOf = (baseUrl: string, settings: Record<string, string>): string => baseUrl.replace(/\{([a-z][a-z0-9_]*)\}/g, (_, k: string) => settings[k] ?? '').replace(/\/+$/, '');

type Buildable = Pick<ServiceAction, 'method' | 'path'> & Partial<Pick<ServiceAction, 'query' | 'headers' | 'body' | 'bodyFormat' | 'graphql'>>;

// Connection settings fill any {name} an input does not; an input wins.
export function buildRequest(baseUrl: string, action: Buildable, input: Values, settings: Record<string, string>): BuiltRequest {
  const values = { ...settings, ...input };
  const path = action.path.replace(PATH_PART, (_, plus: string, k: string) => { const v = flat(values[k] ?? ''); return plus ? v.split('/').map(encodeURIComponent).join('/') : encodeURIComponent(v); });
  const url = new URL(baseOf(baseUrl, settings) + path);
  // A key that is exactly {name} takes that value, so a filter column can be an input; an empty one drops the pair.
  for (const [raw, v] of Object.entries((render(action.query ?? {}, values) as Values))) {
    const named = WHOLE.exec(raw);
    const k = named ? values[named[1]] : raw;
    if (typeof k === 'string' && k && v !== undefined && v !== '') url.searchParams.set(k, flat(v));
  }
  const headers = Object.fromEntries(Object.entries(action.headers ?? {}).map(([k, v]) => [k, String(render(v, values))]));
  let sent: { body: string | undefined; contentType: string };
  if (action.graphql) sent = { body: JSON.stringify({ query: action.graphql.query, variables: render(action.graphql.variables ?? {}, values) }), contentType: 'application/json' };
  else sent = bodyOf(action.body, values, action.bodyFormat);
  const { body, contentType } = sent;
  if (body !== undefined && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['content-type'] = contentType;
  return { method: action.method, url: url.toString(), headers, body };
}

// Dotted path with [field=value] and [index] steps: payload.headers[name=Subject].value
export function dig(value: unknown, path: string): unknown {
  let at = value;
  for (const seg of path.split(/(?<!\\)\./).filter(Boolean).map((s) => s.replace(/\\\./g, '.'))) {
    const m = /^([^[\]]*)(?:\[([^\]]+)\])?$/.exec(seg);
    if (!m) return undefined;
    if (m[1]) at = at && typeof at === 'object' ? (at as Values)[m[1]] : undefined;
    if (m[2] !== undefined) {
      if (!Array.isArray(at)) return undefined;
      const eq = m[2].indexOf('=');
      at = eq < 0 ? at[Number(m[2])] : at.find((x) => x && typeof x === 'object' && String((x as Values)[m[2].slice(0, eq)]).toLowerCase() === m[2].slice(eq + 1).toLowerCase());
    }
    if (at === undefined) return undefined;
  }
  return at;
}

export function extract(body: unknown, how: ServiceAction['output']): unknown {
  const e = how?.extract;
  if (e === undefined) return body;
  if (typeof e === 'string') return dig(body, e) ?? null;
  const field = (p: string | { from: string; each: Record<string, string> }) => {
    if (typeof p === 'string') return dig(body, p) ?? null;
    const list = dig(body, p.from);
    return Array.isArray(list) ? list.map((item) => Object.fromEntries(Object.entries(p.each).map(([k, q]) => [k, dig(item, q) ?? null]))) : [];
  };
  return Object.fromEntries(Object.entries(e).map(([k, p]) => [k, field(p)]));
}

const TYPES: Record<string, (v: unknown) => boolean> = {
  string: (v) => typeof v === 'string', number: (v) => typeof v === 'number', integer: Number.isInteger, boolean: (v) => typeof v === 'boolean',
  array: Array.isArray, object: (v) => typeof v === 'object' && v !== null && !Array.isArray(v),
  file: (v) => !!v && typeof v === 'object' && typeof (v as { fileId?: unknown }).fileId === 'string' && typeof (v as { name?: unknown }).name === 'string',
};

export function inputProblems(schema: InputSchema, input: Values): string[] {
  const out: string[] = [];
  for (const r of schema.required ?? []) if (input[r] === undefined || input[r] === '') out.push(`"${r}" is required.`);
  for (const [k, v] of Object.entries(input)) {
    const p = schema.properties[k];
    if (!p) out.push(`"${k}" is not an input of this action.`);
    else if (v !== undefined && v !== null && !TYPES[p.type]?.(v)) out.push(`"${k}" must be ${p.type === 'array' ? 'a list' : p.type === 'file' ? 'a file from an earlier step' : `a ${p.type}`}.`);
    else if (Array.isArray(p.enum) && v !== undefined && !p.enum.includes(v)) out.push(`"${k}" must be one of ${p.enum.map(String).join(', ')}.`);
    else if (typeof p.pattern === 'string' && typeof v === 'string' && !new RegExp(p.pattern).test(v)) out.push(`"${k}" does not look right.`);
  }
  return out;
}
