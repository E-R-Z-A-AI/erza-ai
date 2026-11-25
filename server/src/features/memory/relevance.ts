import type { MemoryEntry } from '../../../../contracts/api.ts';
import { foldedTerms } from '../../shared/text.ts';

export interface MatchTuning { minChars: number; prefixChars: number }

const termsOf = (text: string, minChars: number) => [...new Set(foldedTerms(text).filter((t) => t.length >= minChars))];

// Same word, or forms of one ("migrate", "migrations") sharing their first prefixChars letters.
const same = (a: string, b: string, prefixChars: number) => a === b || (a.length >= prefixChars && b.length >= prefixChars && a.slice(0, prefixChars) === b.slice(0, prefixChars));

// How many of the request's words an entry shares. A word found in more than half the entries ("the", "في") tells
// nothing apart, so it does not count; that holds in any language without a list of common words.
export function relevance(request: string, entries: MemoryEntry[], t: MatchTuning): Map<string, number> {
  const own = new Map(entries.map((e) => [e.id, termsOf([e.text, e.why, e.alternative].filter(Boolean).join(' '), t.minChars)]));
  const hits = (q: string) => entries.filter((e) => own.get(e.id)!.some((w) => same(q, w, t.prefixChars)));
  const telling = termsOf(request, t.minChars).filter((q) => entries.length < 3 || hits(q).length <= entries.length / 2);
  return new Map(entries.map((e) => [e.id, telling.filter((q) => own.get(e.id)!.some((w) => same(q, w, t.prefixChars))).length]));
}
