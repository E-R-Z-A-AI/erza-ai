import { foldedTerms, foldText } from '../../../shared/text.ts';
import { containsTerm, isShort } from './snippet.ts';
import type { IndexStore, PassageRow } from './store.ts';

// partial: the file holds less than strongCoverage of the question's weight, so it is shown as a weaker lead.
// It is a word for the reader, not an order: of a long question no file holds half.
export interface Ranked { row: PassageRow; score: number; partial: boolean }
export interface RankOptions { pool: number; nameWeight: number; perFile: number; strongCoverage: number; sizeExponent: number }

// The Arabic article and the prefixes it fuses with go, so "الدفع" also finds "دفع" and "بالدفع".
const bare = (term: string) => term.replace(/^(?:وال|بال|فال|كال|لل|ال)(?=\p{Script=Arabic}{3})/u, '');

// An identifier such as ORDERS_PORT stays one term: its parts alone would match every file that says "port".
export function queryTerms(query: string, max: number): string[] {
  const terms = foldText(query).split(/\s+/).flatMap((token) => {
    const id = /[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)+/u.exec(token)?.[0];
    return id ? [id] : foldedTerms(token).map(bare);
  });
  return [...new Set(terms)].slice(0, max);
}

// Each term becomes one quoted FTS5 string, so nothing the person types is read as query syntax.
const quote = (term: string) => `"${term.replaceAll('"', '""')}"`;

function candidatesFor(store: IndexStore, terms: string[], options: RankOptions, has: (row: PassageRow, t: string) => boolean): (PassageRow & { rank: number })[] {
  const long = terms.filter((t) => !isShort(t));
  if (long.length) return store.match(long.map(quote).join(' OR '), options.nameWeight, options.pool);
  // The trigram index cannot see terms under three characters, so these are found by scanning.
  const found: (PassageRow & { rank: number })[] = [];
  if (!terms.length) return found;
  for (const row of store.containing(terms[0])) {
    if (!terms.every((t) => has(row, t))) continue;
    found.push({ ...row, rank: 0 });
    if (found.length >= options.pool) break;
  }
  return found;
}

const SURE = 1e-9;

// How unlikely it is that a file of this many passages holds a term by chance, when share of all passages hold it:
// a rare word counts for more, and a word found somewhere in a large file says less than one found in one passage.
// The exponent softens size, since the passages of one file are about one thing and not independent draws.
function evidence(share: number, passages: number, exponent: number): number {
  const p = Math.min(1 - SURE, Math.max(SURE, share));
  return -Math.log(-Math.expm1(passages ** exponent * Math.log1p(-p)));
}

// Files ordered by the evidence of the query's terms they hold, then by their best passage's bm25; each file shows
// its passages that hold the most. A plain count of terms put the largest prose files first for every long question.
// shortcut: only the best candidatePool passages are considered, so total is a lower bound for a very common query.
export function rank(store: IndexStore, terms: string[], options: RankOptions): { ranked: Ranked[]; total: number } {
  const has = (row: PassageRow, t: string) => containsTerm(row.folded, t, row.text) || containsTerm(row.name, t, row.path.replace(/[/\\._-]+/g, ' '));
  const files = new Map<string, { covered: Set<string>; passages: { row: PassageRow; covered: string[]; bm25: number }[] }>();
  const holding = new Map<string, number>();
  let candidates = 0;
  for (const row of candidatesFor(store, terms, options, has)) {
    const covered = terms.filter((t) => has(row, t));
    // The trigram index also finds a term inside another word; such a passage holds none of the query's words.
    if (!covered.length) continue;
    candidates++;
    const file = files.get(row.path) ?? { covered: new Set<string>(), passages: [] };
    for (const t of covered) { file.covered.add(t); holding.set(t, (holding.get(t) ?? 0) + 1); }
    file.passages.push({ row, covered, bm25: row.rank });
    files.set(row.path, file);
  }
  const all = Math.max(1, store.counts().passages);
  // The trigram index cannot count a term under three characters, so its share comes from the candidates: among
  // them when longer terms chose them, among all passages when a scan chose them for holding every term.
  // Half a passage is added to every count: a term no passage holds is rare, not impossible.
  const among = terms.every(isShort) ? all : Math.max(1, candidates);
  const share = new Map(terms.map((t) => [t, isShort(t) ? ((holding.get(t) ?? 0) + 0.5) / (among + 1) : (store.count(quote(t)) + 0.5) / (all + 1)]));
  const weigh = (held: Iterable<string>, passages: number) => { let sum = 0; for (const t of held) sum += evidence(share.get(t) ?? 1, passages, options.sizeExponent); return sum; };
  const sizes = store.passageCounts([...files.keys()]);
  // The terms of a file's best passage count in full, since one passage is one place; the terms it holds only
  // elsewhere count for less the larger it is. A long document whose one section answers the question keeps its
  // place, and a long file that mentions every word somewhere does not take the lead.
  const ordered = [...files].map(([file, f]) => {
    const passages = f.passages.map((p) => ({ ...p, weight: weigh(p.covered, 1) })).sort((a, b) => b.weight - a.weight || a.bm25 - b.bm25);
    const elsewhere = [...f.covered].filter((t) => !passages[0].covered.includes(t));
    return { weight: passages[0].weight + weigh(elsewhere, sizes.get(file) ?? 1), passages };
  }).sort((a, b) => b.weight - a.weight || a.passages[0].bm25 - b.passages[0].bm25);
  // Against the whole question, terms no file holds included: a file that holds one common word of three is a weaker lead.
  const strong = weigh(terms, 1) * options.strongCoverage;
  const ranked = ordered.flatMap((f) => f.passages.slice(0, options.perFile).map((p): Ranked => ({ row: p.row, score: Number(f.weight.toFixed(4)), partial: f.weight < strong })));
  return { ranked, total: files.size };
}
