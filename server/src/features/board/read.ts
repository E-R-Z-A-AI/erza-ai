import { CARD_STATUSES, type BoardCard, type BoardCardRow, type BoardListResponse, type BoardQuery, type CardStatus } from '../../../../contracts/board.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';
import { orderBy, where } from './query.ts';
import { CARD_SELECT, toCard, toRow, type CardRow } from './rows.ts';

export async function fetchCard(db: Database, scope: Scope, projectId: string, id: string): Promise<BoardCard | null> {
  const r = (await db.query<CardRow>(`SELECT ${CARD_SELECT} FROM board_card c WHERE c.id = $1 AND c.project_id = $2 AND c.scope_kind = $3 AND c.scope_id = $4`, [id, projectId, scope.kind, scope.id]))[0];
  return r ? toCard(r) : null;
}

export async function listCards(db: Database, scope: Scope, projectId: string, q: BoardQuery, page: number): Promise<BoardListResponse> {
  const w = where(scope, projectId, q, true);
  const limit = Math.min(q.limit ?? page, page);
  const offset = q.after ? Math.max(0, Number.parseInt(q.after, 10) || 0) : 0;
  const rows = await db.query<CardRow>(`SELECT ${CARD_SELECT} FROM board_card c WHERE ${w.sql} ORDER BY ${orderBy(q.sort)} LIMIT ${'$' + (w.params.length + 1)} OFFSET ${'$' + (w.params.length + 2)}`, [...w.params, limit + 1, offset]);
  const c = where(scope, projectId, q, false);
  const grouped = await db.query<{ status: CardStatus; n: number }>(`SELECT c.status, count(*)::int AS n FROM board_card c WHERE ${c.sql} GROUP BY c.status`, c.params);
  const counts = Object.fromEntries(CARD_STATUSES.map((s) => [s, grouped.find((g) => g.status === s)?.n ?? 0])) as Record<CardStatus, number>;
  return { cards: rows.slice(0, limit).map(toRow), next: rows.length > limit ? String(offset + limit) : null, counts };
}

export async function everyCard(db: Database, scope: Scope, projectId: string): Promise<BoardCardRow[]> {
  const w = where(scope, projectId, {}, true);
  return (await db.query<CardRow>(`SELECT ${CARD_SELECT} FROM board_card c WHERE ${w.sql} ORDER BY ${orderBy('position')}`, w.params)).map(toRow);
}

export async function everyFullCard(db: Database, scope: Scope, projectId: string): Promise<BoardCard[]> {
  const w = where(scope, projectId, {}, true);
  return (await db.query<CardRow>(`SELECT ${CARD_SELECT} FROM board_card c WHERE ${w.sql} ORDER BY ${orderBy('position')}`, w.params)).map(toCard);
}
