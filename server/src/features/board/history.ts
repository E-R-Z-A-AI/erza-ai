import type { CardAssignee, CardKind, CardStatus } from '../../../../contracts/board.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import { json } from './rows.ts';

export interface WorkRecord {
  card: { id: string; number: number; title: string; kind: CardKind; status: CardStatus; labels: string[]; assignee: CardAssignee | null; budgetUsd: number | null; blocked: boolean; createdAt: string; doneAt: string | null };
  runs: { startedAt: string; endedAt: string | null; costUsd: number | null; filesWritten: number }[];
  moves: { at: string; from: CardStatus; to: CardStatus }[];
}

interface CardLine { id: string; number: number; title: string; kind: CardKind; status: CardStatus; labels: unknown; assignee: unknown; budget_usd: number | null; blocked: boolean; created_at: string; done_at: string | null }

// Cards with their runs and status moves, so cost and time can be worked out without the board's own stores.
export async function workRecords(db: Database, projectId: string, only?: readonly string[]): Promise<WorkRecord[]> {
  const cards = await db.query<CardLine>(
    `SELECT c.id, c.number, c.title, c.kind, c.status, c.labels, c.assignee, c.budget_usd, c.created_at, c.done_at,
       EXISTS (SELECT 1 FROM board_dependency d JOIN board_card b ON b.id = d.blocked_by WHERE d.card_id = c.id AND b.status <> 'done') AS blocked
     FROM board_card c WHERE c.project_id = $1 AND c.kind = 'card'${only ? ' AND c.id = ANY($2::text[])' : ''} ORDER BY c.number`, only ? [projectId, [...only]] : [projectId]);
  const ids = cards.map((c) => c.id);
  const runs = await db.query<{ card_id: string; started_at: string; ended_at: string | null; cost_usd: number | null; files_written: number }>('SELECT card_id, started_at, ended_at, cost_usd, files_written FROM board_run WHERE card_id = ANY($1::text[]) ORDER BY seq', [ids]);
  const moves = await db.query<{ card_id: string; at: string; data: unknown }>("SELECT card_id, at, data FROM board_activity WHERE card_id = ANY($1::text[]) AND kind = 'status' ORDER BY at, id", [ids]);
  return cards.map((c) => ({
    card: { id: c.id, number: c.number, title: c.title, kind: c.kind, status: c.status, labels: json<string[]>(c.labels), assignee: json<CardAssignee | null>(c.assignee), budgetUsd: c.budget_usd, blocked: c.blocked === true, createdAt: c.created_at, doneAt: c.done_at },
    runs: runs.filter((r) => r.card_id === c.id).map((r) => ({ startedAt: r.started_at, endedAt: r.ended_at, costUsd: r.cost_usd, filesWritten: r.files_written })),
    moves: moves.filter((m) => m.card_id === c.id).map((m) => ({ at: m.at, ...json<{ from: CardStatus; to: CardStatus }>(m.data) })),
  }));
}
