import type { CodeEmbedding } from '../../../shared/config.ts';
import type { IndexStore } from './store.ts';

export interface SemanticNote { service: string; error: string | null }

// Stored unit length, so cosine similarity is a plain dot product.
export function normalised(vector: Float32Array): Float32Array {
  let sum = 0;
  for (const x of vector) sum += x * x;
  const norm = Math.sqrt(sum) || 1;
  return vector.map((x) => x / norm);
}

// Prose a small text model reads well: documents, scans and recordings read into text, and the kit's knowledge files.
// Code is found by its words and names, which most of every software project's passages are; `files` reads one summary per code file.
const PROSE_TYPES = ['md', 'mdx', 'txt', 'rst', 'adoc', 'org', 'html', 'htm', 'csv', 'pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'tif', 'tiff', 'mp3', 'wav', 'm4a', 'ogg', 'flac', 'webm', 'mp4', 'mov'];
const PROSE = `(f.type IN (${PROSE_TYPES.map((t) => `'${t}'`).join(',')}) OR p.path LIKE '.agents/%' OR p.path = 'AGENTS.md')`;
const FIRST = 'p.id = (SELECT min(id) FROM passage WHERE path = p.path)';
const meant = (code: CodeEmbedding) => (code === 'all' ? '1' : code === 'files' ? `(${PROSE} OR ${FIRST})` : PROSE);
// A summary vector stands in for its file's first passage until `all` replaces it with the passage's own.
const done = (code: CodeEmbedding) => (code === 'files' ? 'v.service = ?' : 'v.service = ? AND v.summary = 0');
const WORDS = `SELECT group_concat(name, ' ') FROM (SELECT name FROM symbol WHERE path = p.path ORDER BY line LIMIT ?)`;

export interface Pending { id: number; path: string; text: string; embed: string; summary: boolean }

const view = (blob: Uint8Array): Float32Array => (blob.byteOffset % 4 === 0
  ? new Float32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4)
  : new Float32Array(blob.slice().buffer));

// Vectors of one project, one per passage, tagged with the service that made them; another service's are ignored.
export class VectorStore {
  private readonly store: IndexStore;

  constructor(store: IndexStore) { this.store = store; }

  // chars bounds a code file's summary: its path, the names of its symbols, then its first lines.
  pending(service: string, limit: number, code: CodeEmbedding, summary: { chars: number; symbols: number }): Pending[] {
    const rows = this.store.db.prepare(`SELECT p.id, p.path, p.text, NOT ${PROSE} AS code, (${WORDS}) AS words FROM passage p JOIN file f ON f.path = p.path LEFT JOIN vector v ON v.id = p.id AND ${done(code)} WHERE v.id IS NULL AND ${meant(code)} ORDER BY p.id LIMIT ?`)
      .all(summary.symbols, service, limit) as { id: number; path: string; text: string; code: number; words: string | null }[];
    return rows.map((r) => {
      const whole = code === 'files' && r.code === 1;
      return { id: r.id, path: r.path, text: r.text, summary: whole, embed: whole ? [r.path, r.words ?? '', r.text].join('\n').slice(0, summary.chars) : `${r.path}\n${r.text}` };
    });
  }

  // The passages read by meaning, and how many of them already are; `files` counts a code file as its first passage.
  progress(service: string, code: CodeEmbedding): { passages: number; vectors: number } {
    const passages = (this.store.db.prepare(`SELECT count(*) AS n FROM passage p JOIN file f ON f.path = p.path WHERE ${meant(code)}`).get() as { n: number }).n;
    const vectors = (this.store.db.prepare(`SELECT count(*) AS n FROM vector v JOIN passage p ON p.id = v.id JOIN file f ON f.path = p.path WHERE ${done(code)} AND ${meant(code)}`).get(service) as { n: number }).n;
    return { passages, vectors };
  }

  // The text must still match: a passage re-indexed while its batch was out can reuse the id.
  put(service: string, items: { id: number; text: string; vector: Float32Array; summary: boolean }[]): void {
    const insert = this.store.db.prepare('INSERT OR REPLACE INTO vector(id, service, data, summary) SELECT id, ?, ?, ? FROM passage WHERE id = ? AND text = ?');
    this.store.transaction(() => {
      this.store.changed();
      for (const { id, text, vector, summary } of items) { const unit = normalised(vector); insert.run(service, new Uint8Array(unit.buffer, unit.byteOffset, unit.byteLength), summary ? 1 : 0, id, text); }
    });
  }

  count(service: string): number {
    return (this.store.db.prepare('SELECT count(*) AS n FROM vector WHERE service = ?').get(service) as { n: number }).n;
  }

  // shortcut: brute force over every vector of the service; fine to tens of thousands of passages, an ANN index past that.
  // Of the files asked about, those with at least one vector: the others cannot be found by meaning.
  filesWith(service: string, paths: string[]): Set<string> {
    if (!paths.length) return new Set();
    const rows = this.store.db.prepare(`SELECT DISTINCT p.path FROM vector v JOIN passage p ON p.id = v.id WHERE v.service = ? AND p.path IN (${paths.map(() => '?').join(',')})`).all(service, ...paths) as unknown as { path: string }[];
    return new Set(rows.map((r) => r.path));
  }

  // Read in pages by id, with a pause between pages: a large project's search must not hold the server.
  async nearest(service: string, query: Float32Array, limit: number, minScore: number, batch: number, pause: () => Promise<void>): Promise<{ id: number; score: number }[]> {
    const q = normalised(query);
    const top: { id: number; score: number }[] = [];
    const page = this.store.db.prepare('SELECT id, data FROM vector WHERE service = ? AND id > ? ORDER BY id LIMIT ?');
    for (let after = -1; ;) {
      const rows = page.all(service, after, batch) as { id: number; data: Uint8Array }[];
      for (const row of rows) this.consider(row, q, limit, minScore, top);
      if (rows.length < batch) return top;
      after = rows[rows.length - 1].id;
      await pause();
    }
  }

  private consider(row: { id: number; data: Uint8Array }, q: Float32Array, limit: number, minScore: number, top: { id: number; score: number }[]): void {
    const v = view(row.data);
    if (v.length !== q.length) return;
    let score = 0;
    for (let i = 0; i < q.length; i++) score += q[i] * v[i];
    if (score < minScore || (top.length >= limit && score <= top[top.length - 1].score)) return;
    const at = top.findIndex((t) => t.score < score);
    top.splice(at === -1 ? top.length : at, 0, { id: row.id, score });
    if (top.length > limit) top.pop();
  }

  // One unit vector per file: the mean of its passages' vectors.
  fileMeans(service: string): Map<string, Float32Array> {
    const sums = new Map<string, Float32Array>();
    for (const row of this.store.db.prepare('SELECT p.path, v.data FROM vector v JOIN passage p ON p.id = v.id WHERE v.service = ?').iterate(service) as Iterable<{ path: string; data: Uint8Array }>) {
      const v = view(row.data);
      let sum = sums.get(row.path);
      if (!sum) { sum = new Float32Array(v.length); sums.set(row.path, sum); }
      if (sum.length !== v.length) continue;
      for (let i = 0; i < v.length; i++) sum[i] += v[i];
    }
    return new Map([...sums].map(([file, sum]) => [file, normalised(sum)]));
  }

  note(): SemanticNote | null {
    const row = this.store.db.prepare(`SELECT value FROM meta WHERE key = 'semantic'`).get() as { value: string } | undefined;
    return row ? JSON.parse(row.value) as SemanticNote : null;
  }

  setNote(note: SemanticNote): void {
    this.store.changed();
    this.store.db.prepare(`INSERT OR REPLACE INTO meta(key, value) VALUES ('semantic', ?)`).run(JSON.stringify(note));
  }
}
