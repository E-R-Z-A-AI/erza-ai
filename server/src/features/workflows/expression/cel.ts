import { CEL_FUNCTIONS, MACROS } from './cel-functions.ts';
import type { CallBudget, FunctionLibrary } from './functions.ts';
import type { Compiled, CompileResult, ExpressionLanguage } from './port.ts';
import { kind, same } from './values.ts';

type Node =
  | { t: 'lit'; v: unknown }
  | { t: 'id'; name: string }
  | { t: 'get'; obj: Node; key: Node }
  | { t: 'list'; items: Node[] }
  | { t: 'map'; entries: { key: string; v: Node }[] }
  | { t: 'call'; fn: string; args: Node[] }
  | { t: 'un'; op: '!' | '-'; arg: Node }
  | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'if'; cond: Node; a: Node; b: Node }
  | { t: 'macro'; fn: string; list: Node; v: string; body: Node };

type Token = { k: 'num' | 'str' | 'id' | 'op'; v: string; at: number };

class ExprError extends Error {
  readonly at: number;
  constructor(message: string, at: number) { super(message); this.at = at; }
}

const OPS = ['&&', '||', '==', '!=', '<=', '>=', '<', '>', '!', '+', '-', '*', '/', '%', '(', ')', '[', ']', '.', ',', '?', ':', '{', '}'];

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/\d/.test(c)) { const m = /^\d+(\.\d+)?/.exec(src.slice(i))!; out.push({ k: 'num', v: m[0], at: i }); i += m[0].length; continue; }
    if (/[A-Za-z_]/.test(c)) { const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!; out.push({ k: 'id', v: m[0], at: i }); i += m[0].length; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let text = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) { const n = src[j + 1]; text += n === 'n' ? '\n' : n === 't' ? '\t' : n; j += 2; } else text += src[j++];
      }
      if (j >= src.length) throw new ExprError('A text value is not closed.', i);
      out.push({ k: 'str', v: text, at: i });
      i = j + 1;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new ExprError(`Unexpected "${c}".`, i);
    out.push({ k: 'op', v: op, at: i });
    i += op.length;
  }
  return out;
}

// Lowest to highest; each level is left-associative.
const LEVELS: string[][] = [['||'], ['&&'], ['==', '!='], ['<', '<=', '>', '>=', 'in'], ['+', '-'], ['*', '/', '%']];

const RESERVED = new Set(['state', 'inputs', 'true', 'false', 'null', 'in']);

function parse(src: string, lib: FunctionLibrary): Node {
  const tokens = tokenize(src);
  let p = 0;
  const peek = () => tokens[p];
  const isOp = (v: string) => { const t = peek(); return !!t && ((t.k === 'op' && t.v === v) || (v === 'in' && t.k === 'id' && t.v === 'in')); };
  const expect = (v: string) => { if (!isOp(v)) throw new ExprError(`Expected "${v}".`, peek()?.at ?? src.length); p++; };

  const expr = (): Node => {
    const cond = level(0);
    if (!isOp('?')) return cond;
    p++;
    const a = expr();
    expect(':');
    return { t: 'if', cond, a, b: expr() };
  };
  const level = (n: number): Node => {
    if (n === LEVELS.length) return unary();
    let left = level(n + 1);
    for (;;) {
      const op = LEVELS[n].find(isOp);
      if (!op) return left;
      p++;
      left = { t: 'bin', op, a: left, b: level(n + 1) };
    }
  };
  const unary = (): Node => {
    if (isOp('!')) { p++; return { t: 'un', op: '!', arg: unary() }; }
    if (isOp('-')) { p++; return { t: 'un', op: '-', arg: unary() }; }
    return postfix(primary());
  };
  const callArgs = (): Node[] => {
    expect('(');
    const args: Node[] = [];
    if (!isOp(')')) { do { args.push(expr()); } while (isOp(',') && ++p); }
    expect(')');
    return args;
  };
  const call = (fn: string, args: Node[], at: number): Node => {
    const { min, max } = lib.get(fn)!.arity;
    if (args.length < min || args.length > max) throw new ExprError(`${fn}() takes ${min === max ? min : `${min} to ${max}`} arguments, not ${args.length}.`, at);
    return { t: 'call', fn, args };
  };
  const macro = (fn: string, list: Node): Node => {
    const v = peek();
    if (v?.k !== 'id' || RESERVED.has(v.v)) throw new ExprError(`${fn}() needs a plain name for each item as its second argument, as in ${fn}(state.items, x, ...).`, v?.at ?? src.length);
    p++;
    expect(',');
    const body = expr();
    expect(')');
    return { t: 'macro', fn, list, v: v.v, body };
  };
  const postfix = (node: Node): Node => {
    for (;;) {
      if (isOp('.')) {
        p++;
        const t = peek();
        if (t?.k !== 'id') throw new ExprError('Expected a field name after ".".', t?.at ?? src.length);
        p++;
        if (!isOp('(')) { node = { t: 'get', obj: node, key: { t: 'lit', v: t.v } }; continue; }
        if (MACROS.includes(t.v)) { p++; node = macro(t.v, node); continue; }
        if (!lib.get(t.v)) throw new ExprError(`There is no method "${t.v}"; the methods are ${lib.names().join(', ')}, as in state.name.contains('a') or contains(state.name, 'a').`, t.at);
        node = call(t.v, [node, ...callArgs()], t.at);
        continue;
      }
      if (isOp('[')) { p++; const key = expr(); expect(']'); node = { t: 'get', obj: node, key }; continue; }
      return node;
    }
  };
  const primary = (): Node => {
    const t = peek();
    if (!t) throw new ExprError('The condition ends too early.', src.length);
    p++;
    if (t.k === 'num') return { t: 'lit', v: Number(t.v) };
    if (t.k === 'str') return { t: 'lit', v: t.v };
    if (t.k === 'id') {
      if (t.v === 'true' || t.v === 'false') return { t: 'lit', v: t.v === 'true' };
      if (t.v === 'null') return { t: 'lit', v: null };
      if (isOp('(') && MACROS.includes(t.v)) { p++; const list = expr(); expect(','); return macro(t.v, list); }
      if (isOp('(')) {
        if (!lib.get(t.v)) throw new ExprError(`There is no function "${t.v}"; use ${lib.names().join(', ')}.`, t.at);
        return call(t.v, callArgs(), t.at);
      }
      const dotted = isOp('.') && tokens[p + 1]?.k === 'id' && tokens[p + 2]?.k === 'op' && tokens[p + 2].v === '(' ? `${t.v}.${tokens[p + 1].v}` : null;
      if (dotted && lib.get(dotted)) { p += 2; return call(dotted, callArgs(), t.at); }
      return { t: 'id', name: t.v };
    }
    if (t.v === '(') { const inner = expr(); expect(')'); return inner; }
    if (t.v === '[') {
      const items: Node[] = [];
      if (!isOp(']')) { do { items.push(expr()); } while (isOp(',') && ++p); }
      expect(']');
      return { t: 'list', items };
    }
    if (t.v === '{') {
      const entries: { key: string; v: Node }[] = [];
      if (!isOp('}')) {
        do {
          const k = peek();
          if (k?.k !== 'str' && k?.k !== 'id') throw new ExprError('Expected a field name in quotes.', k?.at ?? src.length);
          p++;
          expect(':');
          entries.push({ key: k.v, v: expr() });
        } while (isOp(',') && ++p);
      }
      expect('}');
      return { t: 'map', entries };
    }
    throw new ExprError(`Unexpected "${t.v}".`, t.at);
  };

  const tree = expr();
  if (p < tokens.length) throw new ExprError(`Unexpected "${tokens[p].v}".`, tokens[p].at);
  return tree;
}

// "state.review.score" reads the state key "review": what a validator needs to find a read of a key nothing writes.
function reads(node: Node, out = new Set<string>()): Set<string> {
  const chain: string[] = [];
  let n: Node = node;
  while (n.t === 'get' && n.key.t === 'lit' && typeof n.key.v === 'string') { chain.unshift(n.key.v); n = n.obj; }
  if (n.t === 'id' && chain.length) out.add(`${n.name}.${chain[0]}`);
  else if (n.t === 'id') out.add(n.name);
  const walk = (x: Node) => reads(x, out);
  switch (node.t) {
    case 'get': if (!(n.t === 'id' && node.key.t === 'lit')) walk(node.obj); walk(node.key); break;
    case 'list': node.items.forEach(walk); break;
    case 'map': node.entries.forEach((e) => walk(e.v)); break;
    case 'call': node.args.forEach(walk); break;
    case 'un': walk(node.arg); break;
    case 'bin': walk(node.a); walk(node.b); break;
    case 'if': walk(node.cond); walk(node.a); walk(node.b); break;
    case 'macro': walk(node.list); for (const r of reads(node.body)) if (r.split('.')[0] !== node.v) out.add(r); break;
  }
  return out;
}

interface Run { left: number; call: CallBudget; lib: FunctionLibrary }

const TOO_MANY = 'The condition took too many steps.';

function evaluate(node: Node, scope: Record<string, unknown>, budget: Run): unknown {
  if (--budget.left < 0) throw new Error(TOO_MANY);
  const ev = (n: Node) => evaluate(n, scope, budget);
  const bool = (v: unknown, what: string) => { if (typeof v !== 'boolean') throw new Error(`${what} needs true or false, not ${kind(v)}.`); return v; };
  const num = (v: unknown, op: string) => { if (typeof v !== 'number') throw new Error(`"${op}" needs numbers, not ${kind(v)}.`); return v; };
  switch (node.t) {
    case 'lit': return node.v;
    // A name or field that is not there reads as null, so "state.x != null" is how a condition asks.
    case 'id': return Object.hasOwn(scope, node.name) ? scope[node.name] : null;
    case 'get': {
      const obj = ev(node.obj);
      const key = ev(node.key);
      if (obj === null || typeof obj !== 'object') return null;
      if (Array.isArray(obj)) return typeof key === 'number' && Number.isInteger(key) ? obj[key] ?? null : null;
      return typeof key === 'string' && Object.hasOwn(obj, key) ? (obj as Record<string, unknown>)[key] : null;
    }
    case 'list': return node.items.map(ev);
    case 'map': return Object.fromEntries(node.entries.map((e) => [e.key, ev(e.v)]));
    case 'if': return bool(ev(node.cond), '"?:"') ? ev(node.a) : ev(node.b);
    case 'un': return node.op === '!' ? !bool(ev(node.arg), '"!"') : -num(ev(node.arg), '-');
    case 'call': {
      const args = node.args.map(ev);
      return budget.lib.get(node.fn)!.call(args, budget.call);
    }
    case 'macro': {
      const items = ev(node.list);
      if (!Array.isArray(items)) throw new Error(`${node.fn}() needs a list, not ${kind(items)}.`);
      const cap = budget.lib.limits?.listItems ?? Infinity;
      if (items.length > cap) throw new Error(`${node.fn}() takes at most ${cap} items; this list has ${items.length}.`);
      const each = (x: unknown) => { if (--budget.left < 0) throw new Error(TOO_MANY); return evaluate(node.body, { ...scope, [node.v]: x }, budget); };
      if (node.fn === 'map') return items.map(each);
      if (node.fn === 'filter') return items.filter((x) => bool(each(x), 'filter()'));
      if (node.fn === 'exists') return items.some((x) => bool(each(x), 'exists()'));
      return items.every((x) => bool(each(x), 'all()'));
    }
    case 'bin': {
      if (node.op === '&&') return bool(ev(node.a), '"&&"') && bool(ev(node.b), '"&&"');
      if (node.op === '||') return bool(ev(node.a), '"||"') || bool(ev(node.b), '"||"');
      const a = ev(node.a);
      const b = ev(node.b);
      switch (node.op) {
        case '==': return same(a, b);
        case '!=': return !same(a, b);
        case 'in': if (Array.isArray(b)) return b.some((x) => same(x, a)); if (typeof b === 'string' && typeof a === 'string') return b.includes(a); if (b && typeof b === 'object' && typeof a === 'string') return Object.hasOwn(b, a); throw new Error(`"in" needs a list, text or an object on its right, not ${kind(b)}.`);
        case '+': if (typeof a === 'string' && typeof b === 'string') return a + b; return num(a, '+') + num(b, '+');
        case '-': return num(a, '-') - num(b, '-');
        case '*': return num(a, '*') * num(b, '*');
        case '/': { const d = num(b, '/'); if (d === 0) throw new Error('Division by zero.'); return num(a, '/') / d; }
        case '%': { const d = num(b, '%'); if (d === 0) throw new Error('Division by zero.'); return num(a, '%') % d; }
        default: {
          if (!((typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string'))) throw new Error(`"${node.op}" compares two numbers or two texts, not ${kind(a)} and ${kind(b)}.`);
          return node.op === '<' ? a < b : node.op === '<=' ? a <= b : node.op === '>' ? a > b : a >= b;
        }
      }
    }
  }
}

export function celLanguage(maxChars: number, library: FunctionLibrary = CEL_FUNCTIONS, clock: () => number = Date.now): ExpressionLanguage {
  return {
    id: 'cel',
    compile(source: string): CompileResult {
      if (source.length > maxChars) return { ok: false, error: `A condition is at most ${maxChars} characters.`, at: maxChars };
      let tree: Node;
      try { tree = parse(source, library); } catch (e) { return { ok: false, error: e instanceof RangeError ? 'A condition is nested too deeply.' : (e as Error).message, at: e instanceof ExprError ? e.at : 0 }; }
      const compiled: Compiled = { reads: [...reads(tree)].sort(), evaluate: (scope, maxSteps) => {
        const at = clock();
        const run: Run = { left: maxSteps, lib: library, call: { take: (steps) => { if ((run.left -= steps) < 0) throw new Error(TOO_MANY); }, now: () => at } };
        try { return evaluate(tree, scope, run); } catch (e) { throw e instanceof RangeError ? new Error('A condition is nested too deeply.') : e; } } };
      return { ok: true, compiled };
    },
  };
}
