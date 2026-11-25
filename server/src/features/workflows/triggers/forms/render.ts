import { createHash } from 'node:crypto';
import type { FormField, FormShape } from './schema.ts';

const STYLE = 'body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:24px 16px;background:#f6f6f4;color:#1d1d1b}main{max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:24px}h1{font-size:22px;margin:0 0 16px}label{display:block;margin:16px 0 4px;font-weight:600}input,select,textarea{box-sizing:border-box;width:100%;font:inherit;padding:8px 10px;border:1px solid #b8b8b2;border-radius:8px}input[type=checkbox]{width:auto}small{color:#5c5c57;display:block}.err{color:#a3261b;font-weight:600}button{margin-top:24px;font:inherit;padding:10px 20px;border:0;border-radius:999px;background:#1d1d1b;color:#fff}@media (prefers-color-scheme:dark){body{background:#151514;color:#ececea}main{background:#222220}input,select,textarea{background:#151514;color:#ececea;border-color:#55554f}button{background:#ececea;color:#151514}small{color:#a8a8a2}.err{color:#ff8a7a}}';

export const FORM_CSP = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;

export const escapeHtml = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main><h1 dir="auto">${escapeHtml(title)}</h1>${body}</main></body></html>`;

function control(name: string, f: FormField, value: string, required: boolean, textareaChars: number): string {
  const id = `f_${name}`;
  const req = required ? ' required' : '';
  if (f.type === 'boolean') return `<input type="checkbox" id="${id}" name="${name}"${value ? ' checked' : ''}>`;
  if (f.type === 'number' || f.type === 'integer') {
    const bounds = `${f.minimum !== undefined ? ` min="${f.minimum}"` : ''}${f.maximum !== undefined ? ` max="${f.maximum}"` : ''}`;
    return `<input type="number" id="${id}" name="${name}" step="${f.type === 'integer' ? '1' : 'any'}"${bounds} value="${escapeHtml(value)}"${req}>`;
  }
  const t = f as Extract<FormField, { type: 'string' }>;
  if (t.enum) return `<select id="${id}" name="${name}"${req}><option value=""></option>${t.enum.map((o) => `<option value="${escapeHtml(o)}"${o === value ? ' selected' : ''}>${escapeHtml(o)}</option>`).join('')}</select>`;
  const max = t.maxLength !== undefined ? ` maxlength="${t.maxLength}"` : '';
  if (t.format === 'textarea' || (t.maxLength ?? 0) > textareaChars) return `<textarea id="${id}" name="${name}" rows="5" dir="auto"${max}${req}>${escapeHtml(value)}</textarea>`;
  const type = t.format === 'email' ? 'email' : t.format === 'date' ? 'date' : 'text';
  return `<input type="${type}" id="${id}" name="${name}" dir="auto"${max} value="${escapeHtml(value)}"${req}>`;
}

export interface FormView {
  title: string;
  submitLabel: string;
  action: string;
  csrf: string;
  shape: FormShape;
  textareaChars: number;
  // What the person typed, kept when a submit is sent back with errors.
  typed?: URLSearchParams;
  errors?: Record<string, string>;
}

// Every interpolated value is escaped, there is no script, and the one style block is pinned by its hash in FORM_CSP.
export function renderForm(v: FormView): string {
  const rows = v.shape.fields.map(([name, f]) => {
    const required = v.shape.required.includes(name);
    const value = v.typed ? (f.type === 'boolean' ? (v.typed.has(name) ? 'on' : '') : v.typed.get(name) ?? '') : f.default === undefined || f.default === false ? '' : String(f.default);
    const error = v.errors?.[name];
    return `<label for="f_${name}" dir="auto">${escapeHtml(f.title ?? name)}${required ? ' *' : ''}</label>${f.description ? `<small dir="auto">${escapeHtml(f.description)}</small>` : ''}${control(name, f, value, required, v.textareaChars)}${error ? `<small class="err">${escapeHtml(error)}</small>` : ''}`;
  }).join('');
  return page(v.title, `<form method="post" action="${escapeHtml(v.action)}"><input type="hidden" name="_csrf" value="${escapeHtml(v.csrf)}">${rows}<button type="submit">${escapeHtml(v.submitLabel)}</button></form>`);
}

export const renderMessage = (title: string, text: string): string => page(title, `<p dir="auto">${escapeHtml(text)}</p>`);
