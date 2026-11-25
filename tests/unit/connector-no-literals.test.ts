import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.join(import.meta.dirname, '../..');
const CONN = path.join(ROOT, 'server/src/features/connections');
const MAX_LINES = 300;

// Small arithmetic and protocol or format facts: never a rate, retry, timeout, byte or item limit.
const ANYWHERE = new Set(['0', '1', '2']);
// HTTP statuses, time units, port range, RFC line length, provider error codes, the bar's own thresholds,
// and the rates inside a code connector's definition, which is its service file in code form.
const HTTP = ['200', '401', '300'];
const PROTOCOL: Record<string, string[]> = {
  'calls.ts': HTTP,
  'sdk/code-calls.ts': HTTP,
  'sdk/paginate.ts': HTTP,
  'sdk/retry.ts': ['429', '503', '1000'],
  'sdk/limiter.ts': ['86_400_000', '1000'],
  'sdk/host-guard.ts': ['65_535'],
  'sdk/quality.ts': ['40', '3'],
  'sdk/connectors/redis/index.ts': ['600'],
  'sdk/connectors/facebook-graph/index.ts': [...HTTP, '4', '17', '32', '100', '60'],
  'sdk/connectors/email-imap-smtp/index.ts': ['30'],
  'sdk/connectors/email-imap-smtp/smtp.ts': ['76', '3', '4', '220', '235', '250', '251', '354'],
  'sdk/connectors/email-imap-smtp/mime.ts': ['16', '5'],
};

const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'testing' ? [] : walk(path.join(dir, e.name))) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

const REGEX_BEFORE = '(,=:[!&|?{};+-*%<>~^';

// Skips comments, strings, whole templates and regular expressions, then collects number tokens.
// shortcut: a number inside a template expression is not seen; parse with a real tokenizer if that ever matters.
export function numbersIn(text: string): string[] {
  const out: string[] = [];
  let prev = '';
  for (let i = 0; i < text.length;) {
    const c = text[i]!;
    const two = text.slice(i, i + 2);
    if (two === '//') { const end = text.indexOf('\n', i); if (end < 0) break; i = end; continue; }
    if (two === '/*') { i = text.indexOf('*/', i) + 2; continue; }
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
      i++; prev = 'x'; continue;
    }
    if (c === '/' && (prev === '' || REGEX_BEFORE.includes(prev) || /(return|typeof)\s*$/.test(text.slice(Math.max(0, i - 10), i)))) {
      let cls = false;
      for (i++; i < text.length; i++) {
        const d = text[i];
        if (d === '\\') { i++; continue; }
        if (d === '[') cls = true;
        else if (d === ']') cls = false;
        else if (d === '/' && !cls) break;
      }
      i++;
      while (/[a-z]/i.test(text[i] ?? '')) i++;
      prev = 'x'; continue;
    }
    if (/[0-9]/.test(c) && !/[\w$.]/.test(text[i - 1] ?? '')) {
      const m = /^[0-9][0-9_]*(\.[0-9]+)?/.exec(text.slice(i))!;
      out.push(m[0]); i += m[0].length; prev = 'x'; continue;
    }
    if (/[\w$]/.test(c)) { const m = /^[\w$]+/.exec(text.slice(i))!; i += m[0].length; prev = 'x'; continue; }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

const files = [path.join(CONN, 'calls.ts'), ...walk(path.join(CONN, 'sdk'))];
const rel = (f: string) => path.relative(CONN, f).split(path.sep).join('/');

describe('no literal limits in the connector code', () => {
  it('finds a stray number and skips strings, templates, comments and regular expressions', () => {
    expect(numbersIn("const a = 1; // 99\nconst b = `x${2} 7`; const t = setTimeout(f, 5000); const r = /a{3}/g; const s = '42';")).toEqual(['1', '5000']);
  });

  it('every number in sdk/ and calls.ts is small arithmetic or a listed protocol literal', () => {
    const found: Record<string, string[]> = {};
    for (const f of files) {
      const allowed = new Set([...ANYWHERE, ...(PROTOCOL[rel(f)] ?? [])]);
      const stray = [...new Set(numbersIn(fs.readFileSync(f, 'utf8')).filter((n) => !allowed.has(n)))];
      if (stray.length) found[rel(f)] = stray;
    }
    expect(found).toEqual({});
  });

  it('no connections file passes 300 lines', () => {
    for (const f of walk(CONN)) expect(fs.readFileSync(f, 'utf8').split('\n').length, rel(f)).toBeLessThanOrEqual(MAX_LINES);
  });

  it('every connector setting is in the configuration table', () => {
    const doc = fs.readFileSync(path.join(ROOT, 'docs/configuration.md'), 'utf8');
    for (const k of ['RETRY_MAX', 'RETRY_BASE_MS', 'RETRY_MAX_WAIT_MS', 'LIMITER_QUEUE', 'LIMITER_WAIT_MS', 'ACTION_PAGES', 'ACTION_ITEMS', 'SDK_CALL_MS', 'SDK_SOCKET_BYTES', 'SDK_SOCKETS', 'SDK_STREAM_ITEMS', 'SDK_SEND_BYTES']) expect(doc).toContain(`ACC_CONNECTION_${k}`);
  });
});
