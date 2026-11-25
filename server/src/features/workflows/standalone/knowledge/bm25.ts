import { tokenize } from './tokens.ts';

export interface PackChunk { id: string; doc: string; title: string; section: string; page: number | null; text: string }
export interface Scored { id: string; score: number }
export interface Bm25Options { k1: number; b: number; ngram: number }

export class Bm25Index {
  private readonly opts: Bm25Options;
  private readonly postings = new Map<string, Map<number, number>>();
  private readonly lengths: number[] = [];
  private readonly ids: string[] = [];
  private average = 0;

  constructor(chunks: Iterable<PackChunk>, opts: Bm25Options) {
    this.opts = opts;
    let total = 0;
    for (const c of chunks) {
      const at = this.ids.length;
      const tokens = tokenize(`${c.title} ${c.section} ${c.text}`, opts.ngram);
      this.ids.push(c.id);
      this.lengths.push(tokens.length);
      total += tokens.length;
      const counts = new Map<string, number>();
      for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
      for (const [t, n] of counts) { let p = this.postings.get(t); if (!p) this.postings.set(t, (p = new Map())); p.set(at, n); }
    }
    this.average = this.ids.length ? total / this.ids.length : 0;
  }

  get size(): number { return this.ids.length; }

  // Scores run 0 to 1: the raw score over the most a chunk holding every query piece could earn.
  search(query: string, limit: number): Scored[] {
    const { k1, b } = this.opts;
    const n = this.ids.length;
    const terms = [...new Set(tokenize(query, this.opts.ngram))];
    const raw = new Map<number, number>();
    let ceiling = 0;
    for (const t of terms) {
      const p = this.postings.get(t);
      if (!p) continue;
      const idf = Math.log(1 + (n - p.size + 0.5) / (p.size + 0.5));
      ceiling += idf * (k1 + 1);
      for (const [at, f] of p) raw.set(at, (raw.get(at) ?? 0) + idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (this.lengths[at]! / (this.average || 1))))));
    }
    if (!ceiling) return [];
    return [...raw].map(([at, s]) => ({ id: this.ids[at]!, score: Number((s / ceiling).toFixed(6)) })).sort((x, y) => y.score - x.score || x.id.localeCompare(y.id)).slice(0, limit);
  }
}
