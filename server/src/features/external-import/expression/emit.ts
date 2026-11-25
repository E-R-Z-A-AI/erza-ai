import { FUNCTIONS, METHODS, OPERATORS, REFUSED_ROOTS } from './methods.ts';
import { Unsupported, type Js } from './parse.ts';

// Where the item a step reads lives in ERZA, such as state.fetch.body; alias renames a first field, '' meaning the base itself.
export type DataRef = { path: string; alias?: Readonly<Record<string, string>> } | { problem: string };

export interface ExprScope {
  // The item this step received.
  current(): DataRef;
  // The item the step with this external name produced.
  named(name: string): DataRef;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set(['in', 'true', 'false', 'null', 'state', 'inputs']);

export function celString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/[\u0000-\u001f]/g, '')}"`;
}

export const field = (base: string, key: string): string => (IDENT.test(key) && !RESERVED.has(key) ? `${base}.${key}` : `${base}[${celString(key)}]`);

// A JSON value written as a CEL literal; closing braces are spaced so the text never holds "}}".
export function celLiteral(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return celString(v);
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `[${v.map(celLiteral).join(', ')}]`;
  return `{ ${Object.entries(v as Record<string, unknown>).map(([k, x]) => `${celString(k)}: ${celLiteral(x)}`).join(', ')} }`;
}

const resolved = (ref: DataRef): { path: string; alias?: Readonly<Record<string, string>> } => {
  if ('problem' in ref) throw new Unsupported(ref.problem);
  return ref;
};

const DATES = new Set(['$now', '$today', 'DateTime']);
const DATE_REASON = 'it uses a date of the other tool, which is not translated yet';
const rootOf = (n: Js): string | null => (n.t === 'id' ? n.name : n.t === 'member' || n.t === 'index' ? rootOf(n.obj) : n.t === 'call' ? rootOf(n.callee) : null);
// A read of the other tool's host or a date library refuses the whole expression, whatever method follows it.
function refuseRoot(n: Js): void {
  const root = rootOf(n);
  if (root && Object.hasOwn(REFUSED_ROOTS, root)) throw new Unsupported(REFUSED_ROOTS[root]!);
  if (root && DATES.has(root)) throw new Unsupported(DATE_REASON);
}

const dottedName = (n: Js): string | null => (n.t === 'id' ? n.name : n.t === 'member' ? (dottedName(n.obj) === null ? null : `${dottedName(n.obj)}.${n.prop}`) : null);
const stepName = (n: Js): string | null => (n.t === 'call' && n.callee.t === 'id' && n.callee.name === '$' && n.args.length === 1 && n.args[0]!.t === 'str' ? n.args[0]!.v : null);

// The item of a reader such as $input, $('Name') or $node["Name"], or null when n is not one.
function reader(n: Js, scope: ExprScope): DataRef | null {
  if (n.t === 'id' && n.name === '$input') return scope.current();
  const named = stepName(n);
  if (named !== null) return scope.named(named);
  if (n.t === 'index' && n.obj.t === 'id' && n.obj.name === '$node' && n.key.t === 'str') return scope.named(n.key.v);
  if (n.t === 'member' && n.obj.t === 'id' && n.obj.name === '$node') return scope.named(n.prop);
  return null;
}

// The json of one item, such as $json, $input.item.json or $('Name').first().json; null when n is not one.
function itemJson(n: Js, scope: ExprScope): DataRef | null {
  if (n.t === 'id' && n.name === '$json') return scope.current();
  if (n.t !== 'member' || n.prop !== 'json') return null;
  const o = n.obj;
  const direct = reader(o, scope);
  if (direct) return direct;
  if (o.t === 'member' && o.prop === 'item') return reader(o.obj, scope);
  if (o.t === 'call' && !o.args.length && o.callee.t === 'member' && o.callee.prop === 'first') return reader(o.callee.obj, scope);
  return null;
}

export function emit(n: Js, scope: ExprScope): string {
  const json = itemJson(n, scope);
  if (json) return resolved(json).path;
  switch (n.t) {
    case 'num': return String(n.v);
    case 'str': return celString(n.v);
    case 'tpl': return n.parts.length ? `(${n.parts.map((p) => (typeof p === 'string' ? celString(p) : `string(${emit(p, scope)})`)).join(' + ')})` : '""';
    case 'arr': return `[${n.items.map((x) => emit(x, scope)).join(', ')}]`;
    case 'obj': return `{ ${n.entries.map((e) => `${celString(e.key)}: ${emit(e.v, scope)}`).join(', ')} }`;
    case 'un': return `${n.op}(${emit(n.arg, scope)})`;
    case 'cond': return `(${emit(n.test, scope)} ? ${emit(n.a, scope)} : ${emit(n.b, scope)})`;
    case 'bin': {
      const op = OPERATORS[n.op];
      if (!op) throw new Unsupported(`the operator ${n.op} has no counterpart`);
      return `(${emit(n.a, scope)} ${op} ${emit(n.b, scope)})`;
    }
    case 'id': {
      if (n.name === 'true' || n.name === 'false' || n.name === 'null') return n.name;
      if (n.name === 'undefined') return 'null';
      if (n.name === '$now') return 'now()';
      refuseRoot(n);
      throw new Unsupported(`it reads "${n.name}", which has no counterpart`);
    }
    case 'member': return member(n, scope);
    case 'index': {
      const base = itemJson(n.obj, scope);
      if (base && n.key.t === 'str') return aliased(resolved(base), n.key.v);
      return n.key.t === 'str' ? field(emit(n.obj, scope), n.key.v) : `${emit(n.obj, scope)}[${emit(n.key, scope)}]`;
    }
    case 'call': return call(n, scope);
  }
}

const aliased = (base: { path: string; alias?: Readonly<Record<string, string>> }, key: string): string => {
  const to = base.alias && Object.hasOwn(base.alias, key) ? base.alias[key]! : null;
  return to === null ? field(base.path, key) : to === '' ? base.path : field(base.path, to);
};

function member(n: Extract<Js, { t: 'member' }>, scope: ExprScope): string {
  const base = itemJson(n.obj, scope);
  if (base) return aliased(resolved(base), n.prop);
  refuseRoot(n);
  if (n.prop === 'length') return `size(${emit(n.obj, scope)})`;
  return field(emit(n.obj, scope), n.prop);
}

function call(n: Extract<Js, { t: 'call' }>, scope: ExprScope): string {
  const args = (m: { erza: string; min: number; max: number }, list: Js[], self?: string) => {
    if (list.length < m.min || list.length > m.max) throw new Unsupported(`${m.erza} is called with ${list.length} arguments`);
    return `${m.erza}(${[...(self === undefined ? [] : [self]), ...list.map((x) => emit(x, scope))].join(', ')})`;
  };
  const c = n.callee;
  if (c.t === 'member') {
    if (c.prop === 'all' && !n.args.length) { const r = reader(c.obj, scope); if (r) return resolved(r).path; }
    if (c.obj.t === 'id' && c.obj.name === '$now' && c.prop === 'toISO' && !n.args.length) return 'now()';
    const dotted = dottedName(c);
    if (dotted && Object.hasOwn(FUNCTIONS, dotted)) return args(FUNCTIONS[dotted]!, n.args);
    refuseRoot(c);
    if (Object.hasOwn(METHODS, c.prop)) return args(METHODS[c.prop]!, n.args, emit(c.obj, scope));
    throw new Unsupported(`the method ${c.prop}() has no counterpart`);
  }
  if (c.t === 'id') {
    refuseRoot(c);
    if (c.name === 'parseInt' && n.args.length === 2 && n.args[1]!.t === 'num' && n.args[1]!.v === 10) return args(FUNCTIONS.parseInt!, n.args.slice(0, 1));
    if (Object.hasOwn(FUNCTIONS, c.name)) return args(FUNCTIONS[c.name]!, n.args);
    throw new Unsupported(`the function ${c.name}() has no counterpart`);
  }
  throw new Unsupported('this call has no counterpart');
}
