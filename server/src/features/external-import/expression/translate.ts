import { ImportRefusal } from '../source/schema.ts';
import { celLiteral, celString, emit, type ExprScope } from './emit.ts';
import { parseJs, TooDeep, Unsupported } from './parse.ts';

export interface ExprLimits { chars: number; depth: number }
export type Compile = (src: string) => { ok: true } | { ok: false; error: string };

// A literal is a plain value; cel is one whole expression; template is text with expressions inside.
export type Translated =
  | { kind: 'literal'; value: unknown }
  | { kind: 'cel'; src: string }
  | { kind: 'template'; parts: ({ text: string } | { src: string })[] }
  | { kind: 'fail'; reason: string };

// The text of an external value: '=' marks expression mode, where {{ ... }} holds JavaScript.
function segments(body: string): ({ text: string } | { js: string })[] {
  const out: ({ text: string } | { js: string })[] = [];
  let i = 0;
  while (i < body.length) {
    const open = body.indexOf('{{', i);
    if (open < 0) { out.push({ text: body.slice(i) }); break; }
    if (open > i) out.push({ text: body.slice(i, open) });
    let depth = 0;
    let quote: string | null = null;
    let j = open + 2;
    for (; j < body.length; j++) {
      const c = body[j]!;
      if (quote) { if (c === '\\') j++; else if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
      else if (c === '}') { if (depth === 0 && body[j + 1] === '}') break; depth--; }
    }
    if (j >= body.length) throw new Unsupported('a {{ is not closed');
    out.push({ js: body.slice(open + 2, j) });
    i = j + 2;
  }
  return out.filter((s) => !('text' in s) || s.text !== '');
}

function one(js: string, scope: ExprScope, limits: ExprLimits, compile: Compile): string {
  let src: string;
  try { src = emit(parseJs(js, limits.depth), scope); } catch (e) {
    if (e instanceof TooDeep) throw new ImportRefusal('too-deep', `An expression is nested more than ${limits.depth} levels deep (ACC_EXTERNAL_IMPORT_EXPR_DEPTH).`);
    throw e;
  }
  const compiled = compile(src);
  if (!compiled.ok) throw new Unsupported(`its translation does not read in ERZA: ${compiled.error}`);
  return src;
}

export function translateValue(raw: unknown, scope: ExprScope, limits: ExprLimits, compile: Compile): Translated {
  if (typeof raw !== 'string' || !raw.startsWith('=')) return { kind: 'literal', value: raw };
  if (raw.length > limits.chars) throw new ImportRefusal('too-large', `An expression is ${raw.length} characters; at most ${limits.chars} are imported (ACC_EXTERNAL_IMPORT_EXPR_CHARS).`, 413);
  try {
    const parts = segments(raw.slice(1));
    if (!parts.some((p) => 'js' in p)) return { kind: 'literal', value: raw.slice(1) };
    const out = parts.map((p) => ('js' in p ? { src: one(p.js, scope, limits, compile) } : p));
    return out.length === 1 && 'src' in out[0]! ? { kind: 'cel', src: out[0].src } : { kind: 'template', parts: out };
  } catch (e) {
    if (e instanceof Unsupported) return { kind: 'fail', reason: e.message };
    throw e;
  }
}

export function asCel(t: Exclude<Translated, { kind: 'fail' }>): string {
  if (t.kind === 'literal') return celLiteral(t.value);
  if (t.kind === 'cel') return t.src;
  return t.parts.length === 1 && 'src' in t.parts[0]! ? t.parts[0].src : `(${t.parts.map((p) => ('src' in p ? `string(${p.src})` : celString(p.text))).join(' + ')})`;
}

// Text for a field that renders {{ }}; a literal "{{" is broken up so it is never read as an expression.
export function asText(t: Exclude<Translated, { kind: 'fail' }>): string | null {
  const plain = (s: string) => s.replace(/\{\{/g, '{ {');
  if (t.kind === 'literal') return t.value === null || t.value === undefined ? '' : plain(typeof t.value === 'string' ? t.value : JSON.stringify(t.value));
  const parts = t.kind === 'cel' ? [{ src: t.src }] : t.parts;
  if (parts.some((p) => 'src' in p && p.src.includes('}}'))) return null;
  return parts.map((p) => ('src' in p ? `{{ ${p.src} }}` : plain(p.text))).join('');
}
