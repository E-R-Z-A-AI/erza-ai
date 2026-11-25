export type Re =
  | { t: 'set'; test: (c: number) => boolean }
  | { t: 'cat'; items: Re[] }
  | { t: 'alt'; items: Re[] }
  | { t: 'rep'; item: Re; min: number; max: number }
  | { t: 'bol' }
  | { t: 'eol' };

export class RegexRefused extends Error {}

const SPACE = new Set([9, 10, 11, 12, 13, 32, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]);
const isSpace = (c: number) => SPACE.has(c) || (c >= 0x2000 && c <= 0x200a);
const isDigit = (c: number) => c >= 48 && c <= 57;
const isWord = (c: number) => isDigit(c) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
const LINE_END = new Set([10, 13, 0x2028, 0x2029]);
const CLASSES: Record<string, (c: number) => boolean> = { d: isDigit, D: (c) => !isDigit(c), w: isWord, W: (c) => !isWord(c), s: isSpace, S: (c) => !isSpace(c) };
const CONTROL: Record<string, number> = { n: 10, r: 13, t: 9, f: 12, v: 11 };
const QUANT = /^\{(\d+)(,(\d*))?\}/;

type Escaped = { set: (c: number) => boolean } | { code: number };

export function parseRegex(src: string): Re {
  let i = 0;
  const refuse = (why: string): never => { throw new RegexRefused(why); };

  const escape = (inClass: boolean): Escaped => {
    const c = src[i++];
    if (c === undefined) return refuse('The pattern ends with a lone "\\".');
    if (CLASSES[c]) return { set: CLASSES[c] };
    if (CONTROL[c] !== undefined) return { code: CONTROL[c] };
    if (c === 'b' && inClass) return { code: 8 };
    if (c === 'b' || c === 'B') return refuse('Word boundaries (\\b, \\B) are not supported.');
    if (c === '0' && !isDigit(src.charCodeAt(i))) return { code: 0 };
    if (/[1-9]/.test(c)) return refuse('Back-references (\\1) are not supported.');
    if (c === 'k') return refuse('Named back-references (\\k) are not supported.');
    if (c === 'p' || c === 'P') return refuse('Unicode property escapes (\\p{…}) are not supported.');
    const hex = c === 'x' ? 2 : c === 'u' ? 4 : 0;
    if (hex) {
      const digits = src.slice(i, i + hex);
      if (digits.length !== hex || !/^[0-9a-fA-F]+$/.test(digits)) return refuse(`"\\${c}" needs ${hex} hex digits.`);
      i += hex;
      return { code: parseInt(digits, 16) };
    }
    if (/[A-Za-z0-9]/.test(c)) return refuse(`The escape "\\${c}" is not supported.`);
    return { code: c.charCodeAt(0) };
  };

  const charClass = (): Re => {
    const negate = src[i] === '^';
    if (negate) i++;
    const parts: ((c: number) => boolean)[] = [];
    const single = (): Escaped => {
      if (src[i] === '\\') { i++; return escape(true); }
      return { code: src.charCodeAt(i++) };
    };
    while (src[i] !== ']') {
      if (i >= src.length) refuse('A character class "[" is not closed.');
      const from = single();
      if (src[i] === '-' && src[i + 1] !== ']' && i + 1 < src.length && 'code' in from) {
        i++;
        const to = single();
        if (!('code' in to)) { parts.push((c) => c === from.code, (c) => c === 45, to.set); continue; }
        if (to.code < from.code) refuse('A range in a character class is out of order.');
        parts.push((c) => c >= from.code && c <= to.code);
        continue;
      }
      parts.push('code' in from ? (c) => c === from.code : from.set);
    }
    i++;
    const any = (c: number) => parts.some((p) => p(c));
    return { t: 'set', test: negate ? (c) => !any(c) : any };
  };

  const quantifier = (): { min: number; max: number } | null => {
    const c = src[i];
    if (c === '*') { i++; return { min: 0, max: Infinity }; }
    if (c === '+') { i++; return { min: 1, max: Infinity }; }
    if (c === '?') { i++; return { min: 0, max: 1 }; }
    const m = c === '{' ? QUANT.exec(src.slice(i)) : null;
    if (!m) return null;
    i += m[0].length;
    const min = Number(m[1]);
    const max = m[2] === undefined ? min : m[3] === '' ? Infinity : Number(m[3]);
    if (max < min) refuse('The numbers in {n,m} are out of order.');
    return { min, max };
  };

  const atom = (): Re => {
    const c = src[i];
    if (c === '*' || c === '+' || c === '?' || (c === '{' && QUANT.test(src.slice(i)))) return refuse(`Nothing to repeat before "${c}".`);
    i++;
    if (c === '.') return { t: 'set', test: (x) => !LINE_END.has(x) };
    if (c === '^') return { t: 'bol' };
    if (c === '$') return { t: 'eol' };
    if (c === '[') return charClass();
    if (c === '\\') { const e = escape(false); return { t: 'set', test: 'code' in e ? (x) => x === e.code : e.set }; }
    if (c === '(') {
      if (src[i] === '?') {
        const head = src.slice(i, i + 3);
        if (head.startsWith('?:')) i += 2;
        else if (head.startsWith('?=') || head.startsWith('?!')) refuse('Look-ahead groups are not supported.');
        else if (head === '?<=' || head === '?<!') refuse('Look-behind groups are not supported.');
        else if (head.startsWith('?<')) refuse('Named groups are not supported.');
        else refuse('Flags inside a pattern are not supported.');
      }
      const inner = alternation();
      if (src[i] !== ')') refuse('A group "(" is not closed.');
      i++;
      return inner;
    }
    if (c === ')') return refuse('There is a ")" with no "(".');
    const code = c.charCodeAt(0);
    return { t: 'set', test: (x) => x === code };
  };

  const sequence = (): Re => {
    const items: Re[] = [];
    while (i < src.length && src[i] !== '|' && src[i] !== ')') {
      const item = atom();
      const q = quantifier();
      if (!q) { items.push(item); continue; }
      if (item.t === 'bol' || item.t === 'eol') refuse('An anchor cannot be repeated.');
      if (src[i] === '?') i++;
      if (src[i] === '+') refuse('Possessive quantifiers are not supported.');
      if (quantifier()) refuse('Nothing to repeat: two quantifiers in a row.');
      items.push({ t: 'rep', item, min: q.min, max: q.max });
    }
    return { t: 'cat', items };
  };

  const alternation = (): Re => {
    const items = [sequence()];
    while (src[i] === '|') { i++; items.push(sequence()); }
    return items.length === 1 ? items[0] : { t: 'alt', items };
  };

  const tree = alternation();
  if (i < src.length) refuse('There is a ")" with no "(".');
  return tree;
}
