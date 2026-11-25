import { redactSecrets } from '../../../shared/redact.ts';
import { foldText } from '../../../shared/text.ts';

export const MIN_INDEXED_TERM = 3;
export const isShort = (term: string): boolean => [...term].length < MIN_INDEXED_TERM;
const WORD = /[\p{L}\p{N}]/u;

// Folded text with, for each folded character, the index of the original character it came from.
function foldWithMap(text: string): { folded: string; at: number[] } {
  let folded = '';
  const at: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = foldText(ch);
    for (let k = 0; k < f.length; k++) at.push(i);
    folded += f;
    i += ch.length;
  }
  at.push(i);
  return { folded, at };
}

const LATIN_WORD = /[\p{Script=Latin}\p{N}]/u;
const ARABIC = /\p{Script=Arabic}/u;

// Short terms count only as whole words ("ai" not in "said"); other Latin terms only from a word start ("port" not in
// "support"); Arabic terms anywhere, since ال، و، ب، ل and the like attach to the front of a word.
function occurrences(folded: string, term: string): number[] {
  const found: number[] = [];
  const short = isShort(term);
  const latin = !ARABIC.test(term);
  for (let i = folded.indexOf(term); i >= 0; i = folded.indexOf(term, i + 1)) {
    const before = folded[i - 1] ?? '';
    if (short ? !WORD.test(before) && !WORD.test(folded[i + term.length] ?? '') : !latin || !LATIN_WORD.test(before)) found.push(i);
  }
  return found;
}

// A word inside an identifier, read from the original casing: "wallet" in AddWallet or IWalletNumber.
function innerWords(original: string, term: string): number[] {
  if (isShort(term) || ARABIC.test(term)) return [];
  const lower = original.toLowerCase();
  if (lower.length !== original.length) return [];
  const found: number[] = [];
  for (let i = lower.indexOf(term); i >= 0; i = lower.indexOf(term, i + 1)) {
    const [prev, at, next] = [original[i - 1] ?? '', original[i], original[i + 1] ?? ''];
    if (/\p{Lu}/u.test(at) && (/[\p{Ll}\p{N}]/u.test(prev) || (/\p{Lu}/u.test(prev) && /\p{Ll}/u.test(next)))) found.push(i);
  }
  return found;
}

export function containsTerm(folded: string, term: string, original?: string): boolean {
  return occurrences(folded, term).length > 0 || (original !== undefined && innerWords(original, term).length > 0);
}

const isHeading = (line: string) => /^\s*#/.test(line);

// A mark covers the whole word it sits in, so "budget" lights all of "budgets" and "ميزانية" all of "الميزانية".
function wholeWord(text: string, start: number, end: number): [number, number] {
  while (start > 0 && /[\p{L}\p{N}\p{M}]/u.test(text[start - 1])) start--;
  while (end < text.length && /[\p{L}\p{N}\p{M}]/u.test(text[end])) end++;
  return [start, end];
}

// A window of the passage around its line holding the most query terms, with the matched words located in it.
// lines: how many line breaks of the passage come before that line.
export function snippet(text: string, terms: string[], size: number): { snippet: string; marks: [number, number][]; lines: number } {
  const all = text.split('\n');
  let lines = 0;
  let best = 0;
  // On a tie the content line beats the heading above it.
  all.forEach((line, i) => {
    const folded = foldText(line);
    const count = terms.filter((t) => containsTerm(folded, t, line)).reduce((n, t) => n + t.length, 0);
    if (count > best || (count > 0 && count === best && isHeading(all[lines]) && !isHeading(line))) { best = count; lines = i; }
  });
  const lineStart = all.slice(0, lines).reduce((n, l) => n + l.length + 1, 0);
  const line = foldWithMap(all[lines]);
  let anchor = lineStart;
  for (const term of [...terms].sort((a, b) => b.length - a.length)) {
    const first = occurrences(line.folded, term)[0];
    if (first !== undefined) { anchor = lineStart + line.at[first]; break; }
    const inner = innerWords(all[lines], term)[0];
    if (inner !== undefined) { anchor = lineStart + inner; break; }
  }
  let start = Math.max(0, anchor - Math.floor(size / 3));
  let end = Math.min(text.length, start + size);
  start = Math.max(0, end - size);
  if (start > 0) { const space = text.slice(start, anchor).search(/\s/); if (space >= 0) start += space + 1; }
  if (end < text.length) { const space = text.slice(anchor, end).search(/\s\S*$/); if (space > 0) end = anchor + space; }
  const prefix = start > 0 ? '… ' : '';
  // The stored text was already redacted when indexed; this second pass guards the window as shown.
  const body = redactSecrets(text.slice(start, end).replace(/\s+/g, ' ').trim()).text;
  const tail = end < text.length ? ' …' : '';
  const part = foldWithMap(body);
  const ranges = terms.flatMap((t) => [
    ...occurrences(part.folded, t).map((i): [number, number] => wholeWord(body, part.at[i], part.at[i + t.length]).map((n) => n + prefix.length) as [number, number]),
    ...innerWords(body, t).map((i): [number, number] => [i + prefix.length, i + t.length + prefix.length]),
  ]);
  ranges.sort((a, b) => a[0] - b[0]);
  const marks: [number, number][] = [];
  for (const r of ranges) {
    const last = marks.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else marks.push([...r]);
  }
  return { snippet: `${prefix}${body}${tail}`, marks, lines };
}
