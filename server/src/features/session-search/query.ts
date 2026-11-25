import { containsTerm, isShort, queryTerms } from '../knowledge/index.ts';
import { foldPhrase } from './messages.ts';
import type { MessageRow, Scope, SessionIndex } from './store.ts';

const QUOTED = /["“”«»]([^"“”«»\n]+)["“”«»]/g;

export interface Parsed { phrases: string[]; terms: string[] }
export type Found = MessageRow & { rank: number; complete: boolean };

// Quoted parts must appear as written (after folding); the other words rank, and are all there in a complete match.
export function parseQuery(query: string, maxTerms: number): Parsed {
  const phrases = [...new Set([...query.matchAll(QUOTED)].map((m) => foldPhrase(m[1])).filter(Boolean))];
  return { phrases, terms: queryTerms(query.replace(QUOTED, ' '), maxTerms) };
}

const quote = (text: string) => `"${text.replaceAll('"', '""')}"`;

// Each term or phrase is one quoted FTS5 string, so nothing typed is read as query syntax.
export function candidates(index: SessionIndex, { phrases, terms }: Parsed, scope: Scope, pool: number, rankMax: number): Found[] {
  const longPhrases = phrases.filter((p) => !isShort(p));
  const longTerms = terms.filter((t) => !isShort(t));
  const expression = longPhrases.length ? longPhrases.map(quote).join(' AND ') : longTerms.map(quote).join(' OR ');
  const longest = [...phrases, ...terms].sort((a, b) => b.length - a.length)[0];
  if (!longest) return [];
  const rows = expression ? index.match(expression, scope, pool, rankMax) : index.containing(longest, scope, pool);
  return rows.flatMap((row) => {
    if (!phrases.every((p) => row.folded.includes(p))) return [];
    const covered = terms.filter((t) => containsTerm(row.folded, t, row.text)).length;
    // The trigram index also finds a term inside another word; such a message holds none of the words.
    if (!phrases.length && !covered) return [];
    return [{ ...row, complete: covered === terms.length }];
  });
}
