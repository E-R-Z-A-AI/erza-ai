// A small reader for the JavaScript subset other tools put in expressions; the text is only read, never run.
export type Js =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'tpl'; parts: (string | Js)[] }
  | { t: 'id'; name: string }
  | { t: 'member'; obj: Js; prop: string }
  | { t: 'index'; obj: Js; key: Js }
  | { t: 'call'; callee: Js; args: Js[] }
  | { t: 'un'; op: '!' | '-'; arg: Js }
  | { t: 'bin'; op: string; a: Js; b: Js }
  | { t: 'cond'; test: Js; a: Js; b: Js }
  | { t: 'arr'; items: Js[] }
  | { t: 'obj'; entries: { key: string; v: Js }[] };

export class Unsupported extends Error {}
export class TooDeep extends Error {}

type Tok = { k: 'num' | 'str' | 'id' | 'op' | 'tpl'; v: string; parts?: string[]; exprs?: string[] };

const OPS = ['===', '!==', '&&', '||', '??', '?.', '==', '!=', '<=', '>=', '=>', '<', '>', '!', '+', '-', '*', '/', '%', '(', ')', '[', ']', '.', ',', '?', ':', '{', '}', '='];

function quoted(src: string, i: number, q: string): { v: string; end: number } {
  let v = '';
  let j = i + 1;
  while (j < src.length && src[j] !== q) {
    if (src[j] === '\\' && j + 1 < src.length) { const n = src[j + 1]!; v += n === 'n' ? '\n' : n === 't' ? '\t' : n; j += 2; } else v += src[j++];
  }
  if (j >= src.length) throw new Unsupported('a text value is not closed');
  return { v, end: j + 1 };
}

// A template literal: its text parts and the source of each ${...} between them.
function template(src: string, i: number): { parts: string[]; exprs: string[]; end: number } {
  const parts: string[] = [];
  const exprs: string[] = [];
  let text = '';
  let j = i + 1;
  while (j < src.length && src[j] !== '`') {
    if (src[j] === '\\' && j + 1 < src.length) { text += src[j + 1]; j += 2; continue; }
    if (src[j] === '$' && src[j + 1] === '{') {
      let depth = 0;
      let k = j + 2;
      for (; k < src.length; k++) { if (src[k] === '{') depth++; else if (src[k] === '}') { if (depth === 0) break; depth--; } }
      if (k >= src.length) throw new Unsupported('a ${...} in a template is not closed');
      parts.push(text); text = '';
      exprs.push(src.slice(j + 2, k));
      j = k + 1;
      continue;
    }
    text += src[j++];
  }
  if (j >= src.length) throw new Unsupported('a template text is not closed');
  parts.push(text);
  return { parts, exprs, end: j + 1 };
}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (/\d/.test(c)) { const m = /^\d+(\.\d+)?/.exec(src.slice(i))!; out.push({ k: 'num', v: m[0] }); i += m[0].length; continue; }
    if (/[A-Za-z_$]/.test(c)) { const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i))!; out.push({ k: 'id', v: m[0] }); i += m[0].length; continue; }
    if (c === '"' || c === "'") { const q = quoted(src, i, c); out.push({ k: 'str', v: q.v }); i = q.end; continue; }
    if (c === '`') { const t = template(src, i); out.push({ k: 'tpl', v: '', parts: t.parts, exprs: t.exprs }); i = t.end; continue; }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new Unsupported(`"${c}" is not part of what this import reads`);
    out.push({ k: 'op', v: op });
    i += op.length;
  }
  return out;
}

const LEVELS: string[][] = [['||'], ['&&'], ['===', '!==', '==', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']];
const REFUSED_OPS = new Set(['??', '?.', '=>', '=']);

export function parseJs(src: string, maxDepth: number): Js {
  const toks = tokenize(src);
  let p = 0;
  let depth = 0;
  const deeper = <T>(f: () => T): T => { if (++depth > maxDepth) throw new TooDeep(); try { return f(); } finally { depth--; } };
  const is = (v: string) => toks[p]?.k === 'op' && toks[p]!.v === v;
  const expect = (v: string) => { if (!is(v)) throw new Unsupported(`expected "${v}"`); p++; };
  const refused = () => { const t = toks[p]; if (t?.k === 'op' && REFUSED_OPS.has(t.v)) throw new Unsupported(`"${t.v}" has no counterpart here`); };

  const expr = (): Js => deeper(() => {
    const test = level(0);
    refused();
    if (!is('?')) return test;
    p++;
    const a = expr();
    expect(':');
    return { t: 'cond', test, a, b: expr() };
  });
  const level = (n: number): Js => {
    if (n === LEVELS.length) return unary();
    let left = level(n + 1);
    for (;;) {
      refused();
      const op = LEVELS[n]!.find(is);
      if (!op) return left;
      p++;
      left = { t: 'bin', op, a: left, b: level(n + 1) };
    }
  };
  const unary = (): Js => deeper(() => {
    if (is('!')) { p++; return { t: 'un', op: '!', arg: unary() }; }
    if (is('-')) { p++; return { t: 'un', op: '-', arg: unary() }; }
    return postfix(primary());
  });
  const list = (close: string): Js[] => {
    const items: Js[] = [];
    if (!is(close)) { do { items.push(expr()); } while (is(',') && ++p); }
    expect(close);
    return items;
  };
  const postfix = (node: Js): Js => {
    for (;;) {
      refused();
      if (is('.')) { p++; const t = toks[p]; if (t?.k !== 'id') throw new Unsupported('expected a field name after "."'); p++; node = { t: 'member', obj: node, prop: t.v }; continue; }
      if (is('[')) { p++; const key = expr(); expect(']'); node = { t: 'index', obj: node, key }; continue; }
      if (is('(')) { p++; node = { t: 'call', callee: node, args: list(')') }; continue; }
      return node;
    }
  };
  const primary = (): Js => {
    const t = toks[p++];
    if (!t) throw new Unsupported('the expression ends too early');
    if (t.k === 'num') return { t: 'num', v: Number(t.v) };
    if (t.k === 'str') return { t: 'str', v: t.v };
    if (t.k === 'tpl') {
      const parts: (string | Js)[] = [];
      t.parts!.forEach((text, i) => { if (text) parts.push(text); if (i < t.exprs!.length) parts.push(deeper(() => parseJs(t.exprs![i]!, maxDepth - depth))); });
      return { t: 'tpl', parts };
    }
    if (t.k === 'id') return { t: 'id', name: t.v };
    if (t.v === '(') { const inner = expr(); expect(')'); return inner; }
    if (t.v === '[') return { t: 'arr', items: list(']') };
    if (t.v === '{') {
      const entries: { key: string; v: Js }[] = [];
      if (!is('}')) {
        do {
          const k = toks[p++];
          if (k?.k !== 'str' && k?.k !== 'id') throw new Unsupported('expected a field name in an object');
          expect(':');
          entries.push({ key: k.v, v: expr() });
        } while (is(',') && ++p);
      }
      expect('}');
      return { t: 'obj', entries };
    }
    throw new Unsupported(`"${t.v}" is not part of what this import reads`);
  };

  const tree = expr();
  if (p < toks.length) throw new Unsupported(`"${toks[p]!.v}" is not part of what this import reads`);
  return tree;
}
