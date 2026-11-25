import type { BoardRun, CardAssignee } from '../../../../contracts/board.ts';
import type { SessionStatus } from '../../../../contracts/sessions.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import type { BoardDb } from './db.ts';
import { json } from './rows.ts';

interface RunRow { session_id: string; assignee: unknown; started_at: string; ended_at: string | null; outcome: SessionStatus | null; cost_usd: number | null; files_written: number }
const toRun = (r: RunRow): BoardRun => ({ sessionId: r.session_id, assignee: json<CardAssignee | null>(r.assignee), startedAt: r.started_at, endedAt: r.ended_at, outcome: r.outcome, costUsd: r.cost_usd, filesWritten: r.files_written });

export type RunLink = Pick<BoardRun, 'sessionId' | 'assignee' | 'startedAt'>;

export async function linkRun(db: Database, cardId: string, run: RunLink): Promise<void> {
  await db.run('DELETE FROM board_run WHERE session_id = $1', [run.sessionId]);
  await db.run('INSERT INTO board_run (session_id, card_id, assignee, started_at, seq) VALUES ($1, $2, $3, $4, COALESCE((SELECT MAX(seq) FROM board_run WHERE card_id = $2), 0) + 1)',
    [run.sessionId, cardId, run.assignee ? JSON.stringify(run.assignee) : null, run.startedAt]);
}

export class RunStore {
  private readonly db: BoardDb;
  constructor(db: BoardDb) { this.db = db; }

  // Newest last; linking a session again moves it to the end.
  async link(cardId: string, run: Pick<BoardRun, 'sessionId' | 'assignee' | 'startedAt'>): Promise<void> {
    await (await this.db.open()).transaction((tx) => linkRun(tx, cardId, run));
  }

  async settle(sessionId: string, end: { endedAt: string; outcome: SessionStatus; costUsd: number | null; filesWritten: number }, onlyOpen = false): Promise<{ cardId: string; projectId: string } | null> {
    const db = await this.db.open();
    await db.run('UPDATE board_run SET ended_at = $2, outcome = $3, cost_usd = $4, files_written = $5 WHERE session_id = $1' + (onlyOpen ? ' AND outcome IS NULL' : ''), [sessionId, end.endedAt, end.outcome, end.costUsd, end.filesWritten]);
    const r = (await db.query<{ card_id: string; project_id: string }>('SELECT r.card_id, c.project_id FROM board_run r JOIN board_card c ON c.id = r.card_id WHERE r.session_id = $1', [sessionId]))[0];
    return r ? { cardId: r.card_id, projectId: r.project_id } : null;
  }

  async runs(cardId: string): Promise<BoardRun[]> {
    return (await (await this.db.open()).query<RunRow>('SELECT * FROM board_run WHERE card_id = $1 ORDER BY seq', [cardId])).map(toRun);
  }

  async latest(cardId: string): Promise<string | null> {
    return (await (await this.db.open()).query<{ session_id: string }>('SELECT session_id FROM board_run WHERE card_id = $1 ORDER BY seq DESC LIMIT 1', [cardId]))[0]?.session_id ?? null;
  }

  async cardOf(sessionId: string): Promise<{ cardId: string; projectId: string; latest: boolean } | null> {
    const r = (await (await this.db.open()).query<{ card_id: string; project_id: string; last: string }>(
      'SELECT r.card_id, c.project_id, (SELECT session_id FROM board_run WHERE card_id = r.card_id ORDER BY seq DESC LIMIT 1) AS last FROM board_run r JOIN board_card c ON c.id = r.card_id WHERE r.session_id = $1', [sessionId]))[0];
    return r ? { cardId: r.card_id, projectId: r.project_id, latest: r.last === sessionId } : null;
  }

  async spent(cardId: string): Promise<number> {
    return Number((await (await this.db.open()).query<{ s: number | null }>('SELECT COALESCE(SUM(cost_usd), 0) AS s FROM board_run WHERE card_id = $1', [cardId]))[0]?.s ?? 0);
  }
}
