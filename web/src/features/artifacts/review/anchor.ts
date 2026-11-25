import type { ReviewAnchor } from '../../../../../contracts/api.ts';

// kept: the quoted passage is still there (spacing aside). changed: the text around it is, with something else between.
// gone: the text around it closed up, so the passage was deleted. lost: it cannot be found; the comment stays, marked.
export type AnchorState = 'kept' | 'changed' | 'gone' | 'lost';
export interface Located { state: AnchorState; start: number; end: number }

export function anchorAt(text: string, start: number, end: number, context: number): ReviewAnchor {
  return { quote: text.slice(start, end), prefix: text.slice(Math.max(0, start - context), start), suffix: text.slice(end, end + context), at: start };
}

// The characters that carry meaning, with where each came from. markdown also drops its markup (emphasis, headings,
// quote and table marks, list bullets, link targets), so rendered text and its source compare equal.
interface Flat { text: string; map: number[] }
const MARKUP = /^[ \t]*(?:[-*+]|\d+\.)[ \t]+|\]\([^)\s]*\)|[*_`#>|![\]]/gm;

function flatten(text: string, markdown: boolean): Flat {
  const skip = new Uint8Array(text.length);
  if (markdown) for (const m of text.matchAll(MARKUP)) skip.fill(1, m.index, m.index + m[0].length);
  const map: number[] = [];
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (skip[i] || /\s/.test(text[i])) continue;
    out += text[i];
    map.push(i);
  }
  return { text: out, map };
}

function indexesOf(hay: string, needle: string): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) out.push(i);
  return out;
}

const commonTail = (a: string, b: string) => { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; };
const commonHead = (a: string, b: string) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };

// Of equal passages, the one whose surroundings match the remembered context best, then the one nearest where it was.
function best(hits: number[], score: (at: number) => number, near: (at: number) => number): number {
  return hits.reduce((a, b) => (score(b) > score(a) || (score(b) === score(a) && near(b) < near(a)) ? b : a));
}

function findFlat(hay: Flat, a: ReviewAnchor, markdown: boolean): [number, number] | null {
  const q = flatten(a.quote, markdown).text;
  const hits = indexesOf(hay.text, q);
  if (!hits.length) return null;
  const pre = flatten(a.prefix, markdown).text;
  const suf = flatten(a.suffix, markdown).text;
  const at = best(hits, (i) => commonTail(hay.text.slice(Math.max(0, i - pre.length), i), pre) + commonHead(hay.text.slice(i + q.length, i + q.length + suf.length), suf), (i) => Math.abs(hay.map[i] - a.at));
  return [hay.map[at], hay.map[at + q.length - 1] + 1];
}

// A passage selected in rendered Markdown, found in the source it was rendered from.
export function sourceRange(source: string, rendered: string, start: number, end: number, context: number): [number, number] | null {
  return findFlat(flatten(source, true), anchorAt(rendered, start, end, context), true);
}

// A comment's passage in rendered text, to mark it on screen.
export function renderedRange(rendered: string, a: ReviewAnchor): [number, number] | null {
  return findFlat(flatten(rendered, true), a, true);
}

// The text around a passage is looked for a little at a time: the side nearest the passage first, shorter when an edit
// reached into it. Short probes are only trusted in order and close to the other side.
const PROBES = [24, 12, 6];
const near = (flat: string, side: string, before: boolean): { at: number[]; length: number } => {
  for (const n of PROBES) {
    const probe = before ? side.slice(-n) : side.slice(0, n);
    if (!probe) return { at: [], length: 0 };
    const at = indexesOf(flat, probe);
    if (at.length) return { at: before ? at.map((i) => i + probe.length) : at, length: probe.length };
  }
  return { at: [], length: 0 };
};

// A passage cut out with the words around it leaves the head of its prefix and the tail of its suffix touching. Enough
// of one side surviving, or a little of both, places it; nothing surviving leaves it lost.
const MIN_SURVIVING = 10;
const MIN_BOTH = 4;
function removedAt(flat: Flat, pre: string, suf: string, at: number): number | null {
  const need = Math.min(MIN_SURVIVING, pre.length + suf.length);
  let pick: { len: number; e: number; off: number } | null = null;
  for (let i = 0; i <= pre.length; i++) {
    for (let j = 0; j <= suf.length; j++) {
      const head = pre.slice(0, i), tail = suf.slice(j);
      const s = head + tail;
      const enough = head && tail ? head.length >= MIN_BOTH && tail.length >= MIN_BOTH : s.length >= need;
      if (!s || !enough) continue;
      for (const h of indexesOf(flat.text, s)) {
        const e = h + head.length;
        if ((!suf && e !== flat.text.length) || (!pre && e !== 0)) continue;
        const off = Math.abs((flat.map[e - 1] ?? -1) + 1 - at);
        if (!pick || s.length > pick.len || (s.length === pick.len && off < pick.off)) pick = { len: s.length, e, off };
      }
    }
  }
  return pick && (pick.e === 0 ? 0 : flat.map[pick.e - 1] + 1);
}

export function locate(text: string, a: ReviewAnchor): Located {
  const exact = indexesOf(text, a.quote);
  if (exact.length) {
    const at = best(exact, (i) => commonTail(text.slice(0, i), a.prefix) + commonHead(text.slice(i + a.quote.length), a.suffix), (i) => Math.abs(i - a.at));
    return { state: 'kept', start: at, end: at + a.quote.length };
  }
  const flat = flatten(text, false);
  const loose = findFlat(flat, a, false);
  if (loose) return { state: 'kept', start: loose[0], end: loose[1] };

  // The text around the passage, found in order with a sensible gap between.
  const pre = flatten(a.prefix, false).text;
  const suf = flatten(a.suffix, false).text;
  if (!pre && !suf) return { state: 'lost', start: -1, end: -1 };
  const quoteLength = flatten(a.quote, false).text.length;
  const maxGap = Math.max(400, quoteLength * 4);
  const preEnds = pre ? near(flat.text, pre, true).at : [0];
  const sufStarts = suf ? near(flat.text, suf, false).at : [flat.text.length];
  let pick: [number, number] | null = null;
  for (const pe of preEnds) {
    for (const ss of sufStarts) {
      if (ss < pe || ss - pe > maxGap) continue;
      if (!pick || Math.abs(ss - pe - quoteLength) < Math.abs(pick[1] - pick[0] - quoteLength)) pick = [pe, ss];
    }
  }
  if (!pick) {
    const cut = removedAt(flat, pre, suf, a.at);
    return cut === null ? { state: 'lost', start: -1, end: -1 } : { state: 'gone', start: cut, end: cut };
  }
  if (pick[1] === pick[0]) {
    const at = pick[0] === 0 ? 0 : flat.map[pick[0] - 1] + 1;
    return { state: 'gone', start: at, end: at };
  }
  return { state: 'changed', start: flat.map[pick[0]], end: flat.map[pick[1] - 1] + 1 };
}
