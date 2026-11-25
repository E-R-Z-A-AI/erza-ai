import type { BrowserActionClass, BrowserActionRow, BrowserCloseReason } from '../../../../contracts/browser.ts';
import { migrate, type Database, type DatabaseProviders, type Migration } from '../../shared/infrastructure/database/index.ts';

export const BROWSER_MIGRATIONS: readonly Migration[] = [{
  id: '001-browser',
  up: `CREATE TABLE browser_session (session_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, status TEXT NOT NULL, close_reason TEXT, pid BIGINT, profile_id TEXT, authority_domains TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, last_active_at TEXT NOT NULL, expires_at TEXT NOT NULL, closed_at TEXT);
CREATE INDEX browser_session_owner ON browser_session (owner_kind, owner_id);
CREATE INDEX browser_session_open ON browser_session (status);
CREATE TABLE browser_action (session_id TEXT NOT NULL, seq BIGINT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL, class TEXT NOT NULL, host TEXT, outcome TEXT NOT NULL, approval_id TEXT, detail TEXT NOT NULL DEFAULT '', PRIMARY KEY (session_id, seq));`,
}];

export interface SessionRow { id: string; projectId: string; ownerKind: string; ownerId: string; createdAt: string; expiresAt: string }
// detail: the element's kind and role and the site name only; never typed text, a full address or a field value.
export interface ActionEntry { actor: BrowserActionRow['actor']; kind: string; class: BrowserActionClass; host: string | null; outcome: string; approvalId?: string; detail?: string }

const DAY_MS = 86_400_000;

// The browser_session and browser_action tables: who opened what, and what was done, without page content.
export class BrowserLog {
  private ready: Promise<Database> | null = null;
  private readonly seqs = new Map<string, number>();
  private readonly databases: DatabaseProviders;
  private readonly now: () => Date;

  constructor(databases: DatabaseProviders, now: () => Date = () => new Date()) { this.databases = databases; this.now = now; }

  private db(): Promise<Database> {
    this.ready ??= this.databases.store('structured').then(async (db) => { await migrate(db, 'browser', BROWSER_MIGRATIONS); return db; });
    this.ready.catch(() => { this.ready = null; });
    return this.ready;
  }

  async opened(r: SessionRow): Promise<void> {
    await (await this.db()).run('INSERT INTO browser_session (session_id, project_id, owner_kind, owner_id, status, created_at, last_active_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $6, $7)', [r.id, r.projectId, r.ownerKind, r.ownerId, 'starting', r.createdAt, r.expiresAt]);
  }

  async update(id: string, fields: { status?: string; pid?: number | null; lastActiveAt?: string; authority?: string[] }): Promise<void> {
    const sets: string[] = [];
    const args: unknown[] = [id];
    const put = (column: string, value: unknown) => { args.push(value); sets.push(`${column} = $${args.length}`); };
    if (fields.status !== undefined) put('status', fields.status);
    if (fields.pid !== undefined) put('pid', fields.pid);
    if (fields.lastActiveAt !== undefined) put('last_active_at', fields.lastActiveAt);
    if (fields.authority !== undefined) put('authority_domains', JSON.stringify(fields.authority));
    if (sets.length) await (await this.db()).run(`UPDATE browser_session SET ${sets.join(', ')} WHERE session_id = $1`, args);
  }

  async closed(id: string, reason: BrowserCloseReason): Promise<void> {
    await (await this.db()).run("UPDATE browser_session SET status = 'closed', close_reason = $2, closed_at = $3 WHERE session_id = $1", [id, reason, this.now().toISOString()]);
  }

  async unclosed(): Promise<{ id: string; pid: number | null; createdAt: string }[]> {
    const rows = await (await this.db()).query<{ session_id: string; pid: string | number | null; created_at: string }>("SELECT session_id, pid, created_at FROM browser_session WHERE status <> 'closed'");
    return rows.map((r) => ({ id: r.session_id, pid: r.pid === null ? null : Number(r.pid), createdAt: r.created_at }));
  }

  async append(sessionId: string, e: ActionEntry): Promise<number> {
    const seq = (this.seqs.get(sessionId) ?? 0) + 1;
    this.seqs.set(sessionId, seq);
    await (await this.db()).run('INSERT INTO browser_action (session_id, seq, at, actor, kind, class, host, outcome, approval_id, detail) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
      [sessionId, seq, this.now().toISOString(), e.actor, e.kind, e.class, e.host, e.outcome, e.approvalId ?? null, e.detail ?? '']);
    return seq;
  }

  async list(sessionId: string, after: number, limit: number): Promise<{ rows: BrowserActionRow[]; next: number | null }> {
    const rows = await (await this.db()).query<{ seq: string | number; at: string; actor: BrowserActionRow['actor']; kind: string; class: BrowserActionClass; host: string | null; outcome: string }>(
      'SELECT seq, at, actor, kind, class, host, outcome FROM browser_action WHERE session_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [sessionId, after, limit + 1]);
    const out = rows.slice(0, limit).map((r) => ({ ...r, seq: Number(r.seq) }));
    return { rows: out, next: rows.length > limit ? out.at(-1)!.seq : null };
  }

  async sweep(retentionDays: number): Promise<void> {
    const db = await this.db();
    const before = new Date(this.now().getTime() - retentionDays * DAY_MS).toISOString();
    await db.run("DELETE FROM browser_action WHERE session_id IN (SELECT session_id FROM browser_session WHERE status = 'closed' AND closed_at < $1)", [before]);
    await db.run("DELETE FROM browser_session WHERE status = 'closed' AND closed_at < $1", [before]);
  }
}
