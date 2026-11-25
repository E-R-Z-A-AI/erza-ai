// Docling's PDF parser can break an Arabic line at a diacritic or ligature, set the pieces left to right, and reverse
// the digits of a number inside it ("٢٠٢٦" read as "٦٢٠٢"). The PDF's own text layer, read by pdftotext, keeps the
// logical order. A page is taken from the layer only where it agrees with Docling's words and is measurably less broken.

const MARKS = /[ً-ٰٟ]/g;
const ARABIC = /[ء-يٱ-ۓ]/;
const CONTROLS = /[‎‏‪-‮⁦-⁩]/g;
const PRESENTATION = /[ﭐ-﷿ﹰ-﻿]+/g;

// pdftotext wraps a number inside Arabic in direction marks with no space beside it: each mark becomes a space.
export const plain = (s: string): string => s.replace(CONTROLS, ' ').replace(/ {2,}/g, ' ').replace(PRESENTATION, (m) => m.normalize('NFKC'));
const wordsOf = (s: string): string[] => plain(s).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const bare = (w: string): string => w.replace(MARKS, '');
const arabicWords = (s: string): string[] => wordsOf(s).filter((w) => ARABIC.test(w)).map(bare).filter((w) => w.length > 1);
// Shapes Arabic never has: a mark with no letter under it, or a word that starts with ة or ى.
const impossible = (w: string): boolean => /^[ً-ٰٟةى]/.test(w);
const numbersOf = (s: string): string[] => wordsOf(s).filter((w) => /^[\d٠-٩]{2,}$/.test(w));

export interface PageCheck { agreement: number; doclingBroken: number; layerBroken: number; replace: boolean }

// Docling's words found in the layer, and how many broken words each side has; a number counts as broken in Docling
// when only its reverse is in the layer.
export function checkPage(docling: string, layer: string, minAgreement: number): PageCheck {
  const fromLayer = new Set(arabicWords(layer));
  const own = arabicWords(docling);
  const agreement = own.length ? own.filter((w) => fromLayer.has(w)).length / own.length : 0;
  const layerNumbers = new Set(numbersOf(layer));
  const reversed = numbersOf(docling).filter((n) => !layerNumbers.has(n) && layerNumbers.has([...n].reverse().join(''))).length;
  const doclingBroken = wordsOf(docling).filter(impossible).length + reversed;
  const layerBroken = wordsOf(layer).filter(impossible).length;
  return { agreement, doclingBroken, layerBroken, replace: fromLayer.size > 0 && agreement >= minAgreement && layerBroken < doclingBroken };
}

export const hasArabic = (s: string): boolean => ARABIC.test(s);

// How much two lines share, by their words without marks: Docling's heading against the layer's line for it.
export function likeness(a: string, b: string): number {
  const x = new Set(wordsOf(a).map(bare));
  const y = new Set(wordsOf(b).map(bare));
  if (!x.size || !y.size) return 0;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.min(x.size, y.size);
}

export function vocabulary(texts: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of texts) for (const w of arabicWords(t)) counts.set(w, (counts.get(w) ?? 0) + 1);
  return counts;
}

const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«', '<': '>', '>': '<' };
const flip = (s: string) => [...s].reverse().map((c) => MIRROR[c] ?? c).join('');

const backwards = (w: string) => /^[ةى]/.test(w) && !/[ةى]$/.test(w);

// A PDF that stores Arabic in visual order leaves some runs backwards even after Docling ("ةيرشبلا" for "البشرية").
// A run is turned only around a word that cannot be Arabic forwards (it starts with ة or ى); words beside it join the
// run when their reverse is what the same document says more often. A word whose reverse would start with ة or ى is
// never turned, and frequency alone never starts a run: in a mostly backwards document the wrong form is the common one,
// which is why the caller counts again after each pass.
export function unreverse(text: string, vocab: Map<string, number>): string {
  const parts = text.split(/(\s+)/);
  const verdict = parts.map((part): 'anchor' | 'back' | 'neutral' | 'stop' => {
    if (!part.trim()) return 'neutral';
    if (/[A-Za-z\d٠-٩]/.test(part)) return 'stop';
    const word = bare(part.replace(/[^\p{L}\p{M}]/gu, ''));
    if (word.length < 2 || !ARABIC.test(word)) return 'neutral';
    const back = [...word].reverse().join('');
    if (backwards(back)) return 'stop';
    const seen = vocab.get(word) ?? 0;
    const seenBack = vocab.get(back) ?? 0;
    // A backwards "ال" ends the word; it counts only where the document also has the word forwards.
    if (backwards(word) || (word.length >= 5 && word.endsWith('لا') && back.startsWith('ال') && seenBack > 0)) return 'anchor';
    return seenBack > seen ? 'back' : seen ? 'stop' : 'neutral';
  });
  const out: string[] = [];
  for (let i = 0; i < parts.length;) {
    if (verdict[i] === 'stop' || verdict[i] === 'neutral') { out.push(parts[i++]); continue; }
    let end = i;
    let anchored = false;
    for (let j = i; j < parts.length && verdict[j] !== 'stop'; j++) {
      if (verdict[j] === 'anchor') anchored = true;
      if (verdict[j] === 'anchor' || verdict[j] === 'back') end = j;
    }
    out.push(anchored ? flip(parts.slice(i, end + 1).join('')) : parts.slice(i, end + 1).join(''));
    i = end + 1;
  }
  return out.join('');
}

// pdftotext separates pages with a form feed.
export const pagesOf = (text: string): string[] => text.split('\f').map(plain);
