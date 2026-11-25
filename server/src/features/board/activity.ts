import { randomUUID } from 'node:crypto';
import type { BoardActivity, BoardActor } from '../../../../contracts/board.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import type { BoardDb } from './db.ts';
import { json } from './rows.ts';

interface ActivityRow { id: string; card_id: string; at: string; actor: unknown; kind: BoardActivity['kind']; text: string | null; data: unknown }
const toActivity = (r: ActivityRow): BoardActivity => ({ id: r.id, at: r.at, actor: json(r.actor), kind: r.kind, text: r.text, data: json(r.data) });

// Text is kept for comments only; every other kind carries ids and counts in data.
export async function recordActivity(db: Database, cardId: string, actor: BoardActor, kind: BoardActivity['kind'], text: string | null, data: BoardActivity['data'] = {}): Promise<BoardActivity> {
  const row: ActivityRow = { id: randomUUID(), card_id: cardId, at: new Date().toISOString(), actor, kind, text: kind === 'comment' ? text : null, data };
  await db.run('INSERT INTO board_activity (id, card_id, at, actor, kind, text, data) VALUES ($1, $2, $3, $4, $5, $6, $7)', [row.id, cardId, row.at, JSON.stringify(actor), kind, row.text, JSON.stringify(data)]);
  return toActivity(row);
}

export class ActivityStore {
  private readonly db: BoardDb;
  constructor(db: BoardDb) { this.db = db; }

  async add(cardId: string, actor: BoardActor, kind: BoardActivity['kind'], text: string | null, data: BoardActivity['data'] = {}): Promise<BoardActivity> {
    return recordActivity(await this.db.open(), cardId, actor, kind, text, data);
  }

  async comments(cardId: string): Promise<number> {
    return Number((await (await this.db.open()).query<{ n: number }>("SELECT count(*)::int AS n FROM board_activity WHERE card_id = $1 AND kind = 'comment'", [cardId]))[0]?.n ?? 0);
  }

  // Newest first; the cursor is the position in that order.
  async page(cardId: string, after: string | null, limit: number): Promise<{ items: BoardActivity[]; next: string | null }> {
    const offset = after ? Math.max(0, Number.parseInt(after, 10) || 0) : 0;
    const rows = await (await this.db.open()).query<ActivityRow>('SELECT * FROM board_activity WHERE card_id = $1 ORDER BY at DESC, id DESC LIMIT $2 OFFSET $3', [cardId, limit + 1, offset]);
    return { items: rows.slice(0, limit).map(toActivity), next: rows.length > limit ? String(offset + limit) : null };
  }
}
