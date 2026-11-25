import { listOf, type TranslateContext } from './types.ts';

// One comparison of the other tool's condition builder, written as CEL over two translated sides.
const BINARY: Readonly<Record<string, (a: string, b: string) => string>> = {
  equals: (a, b) => `(${a} == ${b})`, notEquals: (a, b) => `(${a} != ${b})`, equal: (a, b) => `(${a} == ${b})`, notEqual: (a, b) => `(${a} != ${b})`,
  contains: (a, b) => `contains(${a}, ${b})`, notContains: (a, b) => `!contains(${a}, ${b})`,
  startsWith: (a, b) => `startsWith(${a}, ${b})`, notStartsWith: (a, b) => `!startsWith(${a}, ${b})`, endsWith: (a, b) => `endsWith(${a}, ${b})`, notEndsWith: (a, b) => `!endsWith(${a}, ${b})`,
  gt: (a, b) => `(${a} > ${b})`, gte: (a, b) => `(${a} >= ${b})`, lt: (a, b) => `(${a} < ${b})`, lte: (a, b) => `(${a} <= ${b})`,
  larger: (a, b) => `(${a} > ${b})`, largerEqual: (a, b) => `(${a} >= ${b})`, smaller: (a, b) => `(${a} < ${b})`, smallerEqual: (a, b) => `(${a} <= ${b})`,
  regex: (a, b) => `matches(${a}, ${b})`, notRegex: (a, b) => `!matches(${a}, ${b})`,
};
const UNARY: Readonly<Record<string, (a: string) => string>> = {
  true: (a) => `(${a} == true)`, false: (a) => `(${a} == false)`, empty: (a) => `(size(${a}) == 0)`, notEmpty: (a) => `(size(${a}) > 0)`,
  isEmpty: (a) => `(size(${a}) == 0)`, isNotEmpty: (a) => `(size(${a}) > 0)`, exists: (a) => `(${a} != null)`, notExists: (a) => `(${a} == null)`,
};

function one(c: Record<string, unknown>, at: string, cx: TranslateContext, v1: boolean): string {
  const op = String(v1 ? c.operation ?? 'equal' : (c.operator as { operation?: unknown } | undefined)?.operation ?? 'equals');
  const left = cx.cel(v1 ? c.value1 : c.leftValue, `${at}.left`);
  if (Object.hasOwn(UNARY, op)) return UNARY[op]!(left);
  if (Object.hasOwn(BINARY, op)) return BINARY[op]!(left, cx.cel(v1 ? c.value2 : c.rightValue, `${at}.right`));
  return cx.todo(`the comparison "${op}" has no counterpart`);
}

// The condition of an If or of one Switch rule, in the newer list form or the older form grouped by value type.
export function conditionOf(p: Record<string, unknown>, at: string, cx: TranslateContext, combineKey = 'combineOperation'): string {
  const c = p.conditions;
  const list = c && typeof c === 'object' && !Array.isArray(c) ? (c as Record<string, unknown>) : {};
  const parts: string[] = [];
  let join = '&&';
  if (Array.isArray(list.conditions)) {
    listOf(list.conditions).forEach((x, i) => parts.push(one(x, `${at}.conditions[${i}]`, cx, false)));
    if (list.combinator === 'or') join = '||';
  } else {
    for (const group of ['string', 'number', 'boolean', 'dateTime']) listOf(list[group]).forEach((x, i) => parts.push(group === 'dateTime' ? cx.todo('it compares dates, which are not translated yet') : one(x, `${at}.${group}[${i}]`, cx, true)));
    if (p[combineKey] === 'any') join = '||';
  }
  if (!parts.length) return cx.todo('it has no condition this import can read');
  return parts.length === 1 ? parts[0]! : `(${parts.join(` ${join} `)})`;
}
