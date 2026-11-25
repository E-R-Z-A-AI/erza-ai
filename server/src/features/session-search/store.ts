import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { SessionSpeaker } from '../../../../contracts/api.ts';
import { newEntry, quarantineTarget, recordRecovery } from '../../shared/infrastructure/database/index.ts';
import type { Message } from './messages.ts';

// Bumped when the schema or what a message holds changes: an older index is rebuilt rather than misread.
const SCHEMA = 1;

export interface Conversation { id: string; projectId: string; projectName: string; title: string; createdAt: string; signature: string }
export interface MessageRow { id: number; conversation: string; seq: number; who: SessionSpeaker; at: string; text: string; folded: string; title: string; projectId: string; projectName: string }
export interface Scope { projects: string[] | null; who: SessionSpeaker | null }

const COLUMNS = 'm.id, m.conversation, m.seq, m.who, m.at, m.text, m.folded, c.title, c.project_id AS projectId, c.project_name AS projectName';

// The app's own cache of past conversations, under its data folder. Nothing in it is the only copy of anything.
export class SessionIndex {
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();

  private constructor(db: DatabaseSync) { this.db = db; }

  static remove(file: string): void {
    for (const part of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(part, { force: true });
  }

  // An index that cannot be read is moved with a record, like the structured database; a move that fails leaves it and the index unavailable.
  private static setAside(file: string, error: Error): void {
    const dataDir = path.dirname(file);
    const target = quarantineTarget(file);
    const entry = newEntry('session-search-index', file, 'corrupt', error.message, [`open: ${error.message}`]);
    try {
      for (const suffix of ['', '-wal', '-shm']) if (fs.existsSync(`${file}${suffix}`)) fs.renameSync(`${file}${suffix}`, `${target}${suffix}`);
    } catch (e) {
      recordRecovery(dataDir, { ...entry, state: 'unavailable', reason: `The index could not be moved (${(e as Error).message}), so nothing was changed.` });
      throw new Error(`The search index could not be opened and could not be moved aside (${(e as Error).message}).`);
    }
    recordRecovery(dataDir, { ...entry, quarantine: target, state: 'recovered-empty', attempts: [...entry.attempts, 'move: done'] });
    console.error(`The search index of past conversations could not be opened (${error.message}). It was moved to ${target} and a new, empty one was built.`);
  }

  static open(file: string): SessionIndex {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let db: DatabaseSync;
    let opened: DatabaseSync | null = null;
    try {
      opened = new DatabaseSync(file);
      if ((opened.prepare('PRAGMA user_version').get() as { user_version: number }).user_version !== SCHEMA) {
        opened.close();
        SessionIndex.remove(file);
        opened = new DatabaseSync(file);
      }
      db = opened;
    } catch (error) {
      // Windows will not move a file that is still held open.
      try { opened?.close(); } catch { /* already closed */ }
      SessionIndex.setAside(file, error as Error);
      db = new DatabaseSync(file);
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS conversation(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, project_name TEXT NOT NULL, title TEXT NOT NULL, created_at TEXT NOT NULL, signature TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS message(id INTEGER PRIMARY KEY, conversation TEXT NOT NULL, seq INTEGER NOT NULL, who TEXT NOT NULL, at TEXT NOT NULL, text TEXT NOT NULL, folded TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS message_conversation ON message(conversation, seq);
      CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(folded, content='message', content_rowid='id', tokenize='trigram');
      PRAGMA user_version = ${SCHEMA};
    `);
    return new SessionIndex(db);
  }

  close(): void { this.db.close(); }

  private sql(text: string): StatementSync {
    let statement = this.statements.get(text);
    if (!statement) { statement = this.db.prepare(text); this.statements.set(text, statement); }
    return statement;
  }

  transaction<T>(run: () => T): T {
    this.db.exec('BEGIN');
    try { const value = run(); this.db.exec('COMMIT'); return value; } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  signatures(): Map<string, string> {
    return new Map((this.sql('SELECT id, signature FROM conversation').all() as { id: string; signature: string }[]).map((r) => [r.id, r.signature]));
  }

  counts(): { conversations: number; messages: number } {
    return this.sql('SELECT (SELECT count(*) FROM conversation) AS conversations, (SELECT count(*) FROM message) AS messages').get() as { conversations: number; messages: number };
  }

  conversation(id: string): Conversation | null {
    return (this.sql('SELECT id, project_id AS projectId, project_name AS projectName, title, created_at AS createdAt, signature FROM conversation WHERE id = ?').get(id) as Conversation | undefined) ?? null;
  }

  remove(id: string): void {
    this.sql(`INSERT INTO fts(fts, rowid, folded) SELECT 'delete', id, folded FROM message WHERE conversation = ?`).run(id);
    this.sql('DELETE FROM message WHERE conversation = ?').run(id);
    this.sql('DELETE FROM conversation WHERE id = ?').run(id);
  }

  put(c: Conversation, messages: Message[]): void {
    this.remove(c.id);
    this.sql('INSERT INTO conversation(id, project_id, project_name, title, created_at, signature) VALUES (?, ?, ?, ?, ?, ?)').run(c.id, c.projectId, c.projectName, c.title, c.createdAt, c.signature);
    const insert = this.sql('INSERT INTO message(conversation, seq, who, at, text, folded) VALUES (?, ?, ?, ?, ?, ?)');
    const index = this.sql('INSERT INTO fts(rowid, folded) VALUES (?, ?)');
    for (const m of messages) {
      const { lastInsertRowid } = insert.run(c.id, m.seq, m.who, m.at, m.text, m.folded);
      index.run(lastInsertRowid, m.folded);
    }
  }

  private scoped(scope: Scope, params: (string | number)[]): string {
    const where: string[] = [];
    if (scope.projects) { where.push(`c.project_id IN (${scope.projects.map(() => '?').join(',') || 'NULL'})`); params.push(...scope.projects); }
    if (scope.who) { where.push('m.who = ?'); params.push(scope.who); }
    return where.map((w) => ` AND ${w}`).join('');
  }

  // Ranked and cut to the limit on ids alone, then the text read for those: sorting every match with its text attached
  // took most of a second on a word found in most messages. A search matching more than rankMax messages ranks only the
  // newest ones, since ranking all of them would hold up the server as long.
  match(expression: string, scope: Scope, limit: number, rankMax: number): (MessageRow & { rank: number })[] {
    const common = (this.sql('SELECT count(*) AS n FROM (SELECT 1 FROM fts WHERE fts MATCH ? LIMIT ?)').get(expression, rankMax + 1) as { n: number }).n > rankMax;
    const params: (string | number)[] = [expression];
    const filter = this.scoped(scope, params);
    const by = common ? 'fts.rowid DESC' : 'rank';
    const ranked = scope.projects || scope.who
      ? `SELECT fts.rowid AS id, bm25(fts) AS rank FROM fts JOIN message m ON m.id = fts.rowid JOIN conversation c ON c.id = m.conversation WHERE fts MATCH ?${filter} ORDER BY ${by} LIMIT ?`
      : `SELECT fts.rowid AS id, bm25(fts) AS rank FROM fts WHERE fts MATCH ? ORDER BY ${by} LIMIT ?`;
    return this.db.prepare(`
      SELECT ${COLUMNS}, r.rank AS rank FROM (${ranked}) r JOIN message m ON m.id = r.id JOIN conversation c ON c.id = m.conversation
      ORDER BY r.rank`).all(...params, limit) as unknown as (MessageRow & { rank: number })[];
  }

  // For terms too short for the trigram index. Terms are letters and digits only, so nothing in them is a LIKE wildcard.
  containing(term: string, scope: Scope, limit: number): (MessageRow & { rank: number })[] {
    const params: (string | number)[] = [`%${term}%`];
    const filter = this.scoped(scope, params);
    return this.db.prepare(`
      SELECT ${COLUMNS}, 0 AS rank FROM (SELECT m.id FROM message m JOIN conversation c ON c.id = m.conversation WHERE m.folded LIKE ?${filter} ORDER BY m.at DESC LIMIT ?) r
      JOIN message m ON m.id = r.id JOIN conversation c ON c.id = m.conversation ORDER BY m.at DESC`).all(...params, limit) as unknown as (MessageRow & { rank: number })[];
  }

  messages(conversation: string): MessageRow[] {
    return this.sql(`SELECT ${COLUMNS} FROM message m JOIN conversation c ON c.id = m.conversation WHERE m.conversation = ? ORDER BY m.seq`).all(conversation) as unknown as MessageRow[];
  }
}
