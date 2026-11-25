import { redactSecrets } from '../../shared/redact.ts';

export interface Finding { where: string; problem: string }

const TEMPLATE = /^\s*\{\{\s*(?:env|secret)\.[A-Za-z_][A-Za-z0-9_]*\s*\}\}\s*$/;
const PRIVATE_PATH = /\b[A-Za-z]:[\\/]Users[\\/]|(?:^|[\s"'(=])\/(?:home|Users)\/[^/\s]+/;

export interface LintOptions { forbidden: string[] }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isFileRefShaped = (v: unknown): boolean => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { fileId?: unknown }).fileId === 'string' && UUID.test((v as { fileId: string }).fileId) && typeof (v as { name?: unknown }).name === 'string' && typeof (v as { size?: unknown }).size === 'number';

// Walks a JSON value and names each field that holds a literal secret, an identifier of the owner, or a private path.
export function lint(value: unknown, root: string, options: LintOptions): Finding[] {
  const out: Finding[] = [];
  const forbidden = options.forbidden.filter((f) => f.length >= 4).map((f) => f.toLowerCase());
  const check = (where: string, text: string, key?: string) => {
    if (TEMPLATE.test(text)) return;
    if (redactSecrets(text).redacted || (key && redactSecrets(`${key}=${text}`).redacted)) out.push({ where, problem: 'holds what looks like a literal secret; use {{secret.NAME}} instead' });
    if (forbidden.some((f) => text.toLowerCase().includes(f))) out.push({ where, problem: 'holds an identifier or path that belongs to the owner' });
    else if (PRIVATE_PATH.test(text)) out.push({ where, problem: 'holds a private path' });
  };
  const walk = (v: unknown, where: string, key?: string) => {
    if (isFileRefShaped(v)) { out.push({ where, problem: 'holds a file reference; files never travel in an export' }); return; }
    if (typeof v === 'string') check(where, v, key);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${where}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${where}.${k}`, k);
  };
  walk(value, root);
  return out;
}
