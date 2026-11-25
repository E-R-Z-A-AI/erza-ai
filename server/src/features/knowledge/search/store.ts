import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { KnowledgeSkip } from '../../../../../contracts/api.ts';
import { foldText } from '../../../shared/text.ts';
import type { Passage } from './passages.ts';
import { type CodeSymbol, type FileOutline, symbolWords } from './symbols.ts';
import { countPerf } from '../../../shared/perf-counters.ts';

// Bumped when the schema or what extraction produces changes: an older index is rebuilt rather than misread.
const SCHEMA = 6;

export interface FileRow { path: string; bytes: number; modifiedAt: string; type: string; skip: string | null }
export interface SyncStats { indexedAt: string; durationMs: number; added: number; updated: number; removed: number; truncated: boolean }
export interface PassageRow { id: number; path: string; type: string; locations: string; text: string; folded: string; name: string; modifiedAt: string }

const folder = (dataDir: string) => path.join(dataDir, 'knowledge');
export const indexFile = (dataDir: string, projectId: string) => path.join(folder(dataDir), `${projectId.replace(/[^\w-]/g, '_')}.sqlite`);
// The path counts as words of its own, so a file named after the query is found even when its text never says it.
const nameOf = (relative: string) => foldText(relative.replace(/[/\\._-]+/g, ' '));

const lineOf = (location: string) => Number(/\d+/.exec(location)?.[0] ?? 0);
// The symbols declared on the lines a passage covers: their words are part of its name, which ranks above its text.
const symbolsIn = (symbols: CodeSymbol[], locations: string[]): CodeSymbol[] => {
  const from = lineOf(locations[0] ?? '');
  const to = lineOf(locations.at(-1) ?? '');
  return symbols.filter((s) => s.line >= from && s.line <= to);
};

// One project's index: the app's own cache under its data folder, never inside the project. Rebuildable at any time.
export class IndexStore {
  readonly db: DatabaseSync;

  private readonly statements = new Map<string, StatementSync>();

  private constructor(db: DatabaseSync) { this.db = db; }

  private sql(text: string): StatementSync {
    let statement = this.statements.get(text);
    if (!statement) { statement = this.db.prepare(text); this.statements.set(text, statement); }
    return statement;
  }

  static exists(dataDir: string, projectId: string): boolean { return fs.existsSync(indexFile(dataDir, projectId)); }

  static remove(dataDir: string, projectId: string): void {
    const file = indexFile(dataDir, projectId);
    for (const part of [file, `${file}-wal`, `${file}-shm`, file.replace(/[.]sqlite$/, '.map.json')]) fs.rmSync(part, { force: true });
  }

  // For background work: an index removed with its project is not brought back by a job still running.
  static ifExists<T>(dataDir: string, projectId: string, run: (store: IndexStore) => T): T | null {
    if (!IndexStore.exists(dataDir, projectId)) return null;
    const store = IndexStore.open(dataDir, projectId);
    try { return run(store); } finally { store.close(); }
  }

  static open(dataDir: string, projectId: string): IndexStore {
    countPerf('index-open');
    fs.mkdirSync(folder(dataDir), { recursive: true });
    const file = indexFile(dataDir, projectId);
    let db: DatabaseSync;
    try {
      db = new DatabaseSync(file);
      if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version !== SCHEMA) {
        db.close();
        fs.rmSync(file, { force: true });
        db = new DatabaseSync(file);
      }
    } catch {
      // A damaged cache is thrown away and rebuilt; nothing in it is the only copy of anything.
      fs.rmSync(file, { force: true });
      db = new DatabaseSync(file);
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS file(path TEXT PRIMARY KEY, bytes INTEGER NOT NULL, modified_at TEXT NOT NULL, type TEXT NOT NULL, skip TEXT, lines INTEGER);
      CREATE TABLE IF NOT EXISTS symbol(id INTEGER PRIMARY KEY, path TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, line INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS symbol_path ON symbol(path);
      CREATE TABLE IF NOT EXISTS passage(id INTEGER PRIMARY KEY, path TEXT NOT NULL, locations TEXT NOT NULL, text TEXT NOT NULL, folded TEXT NOT NULL, name TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS passage_path ON passage(path);
      CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(folded, name, content='passage', content_rowid='id', tokenize='trigram');
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS vector(id INTEGER PRIMARY KEY, service TEXT NOT NULL, data BLOB NOT NULL, summary INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS vector_service ON vector(service);
      CREATE TABLE IF NOT EXISTS media(path TEXT PRIMARY KEY, key TEXT NOT NULL, kind TEXT NOT NULL, units TEXT, error TEXT);
      INSERT OR IGNORE INTO meta(key, value) VALUES ('version', '0');
      PRAGMA user_version = ${SCHEMA};
    `);
    return new IndexStore(db);
  }

  close(): void { this.db.close(); }

  // Raised by every write that can change what the index reports, so a summary saved at one version is good until the next.
  changed(): void { this.sql(`UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'version'`).run(); }

  version(): number { return Number((this.sql(`SELECT value FROM meta WHERE key = 'version'`).get() as { value: string } | undefined)?.value ?? 0); }

  saved<T>(key: string): { version: number; tag: string; value: T } | null {
    const row = this.sql('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? JSON.parse(row.value) as { version: number; tag: string; value: T } : null;
  }

  // Not a change itself: a summary written while reading leaves the version where it is.
  save(key: string, tag: string, value: unknown): void { this.sql('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(key, JSON.stringify({ version: this.version(), tag, value })); }

  transaction<T>(run: () => T): T {
    this.db.exec('BEGIN');
    try { const value = run(); this.db.exec('COMMIT'); return value; } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  files(): FileRow[] {
    return (this.sql('SELECT path, bytes, modified_at, type, skip FROM file').all() as { path: string; bytes: number; modified_at: string; type: string; skip: string | null }[])
      .map((r) => ({ path: r.path, bytes: r.bytes, modifiedAt: r.modified_at, type: r.type, skip: r.skip }));
  }

  file(relative: string): FileRow | null {
    return (this.sql('SELECT path, bytes, modified_at AS modifiedAt, type, skip FROM file WHERE path = ?').get(relative) as FileRow | undefined) ?? null;
  }

  byIds(ids: number[]): PassageRow[] {
    if (!ids.length) return [];
    return this.db.prepare(`
      SELECT p.id, p.path, f.type, p.locations, p.text, p.folded, p.name, f.modified_at AS modifiedAt
      FROM passage p JOIN file f ON f.path = p.path WHERE p.id IN (${ids.map(() => '?').join(',')})`).all(...ids) as unknown as PassageRow[];
  }

  // Each file's first passage, for a file reached from a hit rather than found by the search.
  firstPassages(paths: string[]): PassageRow[] {
    if (!paths.length) return [];
    return this.db.prepare(`
      SELECT p.id, p.path, f.type, p.locations, p.text, p.folded, p.name, f.modified_at AS modifiedAt
      FROM passage p JOIN file f ON f.path = p.path
      WHERE p.id IN (SELECT min(id) FROM passage WHERE path IN (${paths.map(() => '?').join(',')}) GROUP BY path)`).all(...paths) as unknown as PassageRow[];
  }

  outline(relative: string): { file: FileRow & { lines: number | null }; symbols: CodeSymbol[] } | null {
    const file = this.sql('SELECT path, bytes, modified_at AS modifiedAt, type, skip, lines FROM file WHERE path = ?').get(relative) as (FileRow & { lines: number | null }) | undefined;
    if (!file) return null;
    return { file, symbols: this.sql('SELECT name, kind, line FROM symbol WHERE path = ? ORDER BY line, id').all(relative) as unknown as CodeSymbol[] };
  }

  // Changes whenever a file is added, removed, changed or read again with a different result; a re-check alone keeps it.
  signature(): string {
    const hash = createHash('sha1');
    for (const r of this.sql('SELECT path, bytes, modified_at, skip FROM file ORDER BY path').iterate() as Iterable<{ path: string; bytes: number; modified_at: string; skip: string | null }>) hash.update(`${r.path}\0${r.bytes}\0${r.modified_at}\0${r.skip ?? ''}\n`);
    return `${hash.digest('hex')}:${this.counts().passages}`;
  }

  texts(paths: string[]): { path: string; text: string }[] {
    if (!paths.length) return [];
    return this.db.prepare(`SELECT path, text FROM passage WHERE path IN (${paths.map(() => '?').join(',')}) ORDER BY id`).all(...paths) as { path: string; text: string }[];
  }

  remove(relative: string): void {
    this.changed();
    this.sql('DELETE FROM vector WHERE id IN (SELECT id FROM passage WHERE path = ?)').run(relative);
    this.sql(`INSERT INTO fts(fts, rowid, folded, name) SELECT 'delete', id, folded, name FROM passage WHERE path = ?`).run(relative);
    this.sql('DELETE FROM passage WHERE path = ?').run(relative);
    this.sql('DELETE FROM symbol WHERE path = ?').run(relative);
    this.sql('DELETE FROM file WHERE path = ?').run(relative);
  }

  put(row: FileRow, passages: Passage[], outline?: FileOutline): void {
    this.remove(row.path);
    this.sql('INSERT INTO file(path, bytes, modified_at, type, skip, lines) VALUES (?, ?, ?, ?, ?, ?)').run(row.path, row.bytes, row.modifiedAt, row.type, row.skip, outline?.lines ?? null);
    const symbols = outline?.symbols ?? [];
    for (const s of symbols) this.sql('INSERT INTO symbol(path, name, kind, line) VALUES (?, ?, ?, ?)').run(row.path, s.name, s.kind, s.line);
    const insert = this.sql('INSERT INTO passage(path, locations, text, folded, name) VALUES (?, ?, ?, ?, ?)');
    const index = this.sql('INSERT INTO fts(rowid, folded, name) VALUES (?, ?, ?)');
    const base = nameOf(row.path);
    for (const p of passages) {
      const folded = foldText(p.text);
      const name = symbols.length ? `${base} ${foldText(symbolsIn(symbols, p.locations).map((s) => symbolWords(s.name)).join(' '))}`.trim() : base;
      const { lastInsertRowid } = insert.run(row.path, JSON.stringify(p.locations), p.text, folded, name);
      index.run(lastInsertRowid, folded, name);
    }
  }

  setStats(stats: SyncStats): void { this.changed(); this.sql(`INSERT OR REPLACE INTO meta(key, value) VALUES ('stats', ?)`).run(JSON.stringify(stats)); }

  stats(): SyncStats | null {
    const row = this.sql(`SELECT value FROM meta WHERE key = 'stats'`).get() as { value: string } | undefined;
    return row ? JSON.parse(row.value) as SyncStats : null;
  }

  counts(): { files: number; passages: number; skipped: number } {
    return this.sql('SELECT (SELECT count(*) FROM file WHERE skip IS NULL) AS files, (SELECT count(*) FROM passage) AS passages, (SELECT count(*) FROM file WHERE skip IS NOT NULL) AS skipped').get() as { files: number; passages: number; skipped: number };
  }

  skipped(limit: number, last: string): KnowledgeSkip[] {
    // Files that could not be read come first; the many images and binaries of a folder come last.
    return this.sql('SELECT path, skip AS reason FROM file WHERE skip IS NOT NULL ORDER BY skip = ?, path LIMIT ?').all(last, limit) as unknown as KnowledgeSkip[];
  }

  // Passages that hold the expression: how common a term is in this index.
  count(expression: string): number {
    return (this.sql('SELECT count(*) AS n FROM fts WHERE fts MATCH ?').get(expression) as { n: number }).n;
  }

  passageCounts(paths: string[]): Map<string, number> {
    if (!paths.length) return new Map();
    const rows = this.db.prepare(`SELECT path, count(*) AS n FROM passage WHERE path IN (${paths.map(() => '?').join(',')}) GROUP BY path`).all(...paths) as unknown as { path: string; n: number }[];
    return new Map(rows.map((r) => [r.path, r.n]));
  }

  match(expression: string, nameWeight: number, limit: number): (PassageRow & { rank: number })[] {
    return this.sql(`
      WITH top AS (SELECT rowid AS id, bm25(fts, 1.0, ?) AS rank FROM fts WHERE fts MATCH ? ORDER BY rank LIMIT ?)
      SELECT p.id, p.path, f.type, p.locations, p.text, p.folded, p.name, f.modified_at AS modifiedAt, top.rank
      FROM top JOIN passage p ON p.id = top.id JOIN file f ON f.path = p.path ORDER BY top.rank`).all(nameWeight, expression, limit) as unknown as (PassageRow & { rank: number })[];
  }

  // For terms too short for the trigram index: a scan of the folded text, narrowed by the caller.
  // A Latin term is matched as a whole word in SQL (a superset of the caller's word test), so the thousands of
  // passages that hold it inside another word ("said", "email") are never read into memory.
  containing(term: string): Iterable<PassageRow> {
    const ascii = /^[a-z0-9]+$/.test(term);
    const where = ascii ? "(' ' || p.folded || ' ') GLOB ?1 OR (' ' || p.name || ' ') GLOB ?1" : 'p.folded LIKE ?1 OR p.name LIKE ?1';
    return this.sql(`
      SELECT p.id, p.path, f.type, p.locations, p.text, p.folded, p.name, f.modified_at AS modifiedAt
      FROM passage p JOIN file f ON f.path = p.path
      WHERE ${where}`).iterate(ascii ? `*[^a-z0-9]${term}[^a-z0-9]*` : `%${term}%`) as Iterable<PassageRow>;
  }
}
