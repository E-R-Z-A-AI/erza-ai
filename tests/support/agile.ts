import type { BoardCard } from '../../contracts/board.ts';
import type { BoardWorld } from './board.ts';

let sessions = 0;

// Writes straight to the board store what a finished session and a person's approval would leave there.
export const seed = {
  async run(w: BoardWorld, card: BoardCard, o: { cost: number | null; start?: string; end?: string | null }): Promise<void> {
    const db = await w.app.services.board.db.open();
    const start = o.start ?? new Date(Date.now() - 3_600_000).toISOString();
    await db.run('INSERT INTO board_run (session_id, card_id, assignee, started_at, ended_at, outcome, cost_usd, files_written, seq) VALUES ($1, $2, NULL, $3, $4, $5, $6, 0, COALESCE((SELECT MAX(seq) FROM board_run WHERE card_id = $2), 0) + 1)',
      [`seed-${++sessions}`, card.id, start, o.end === undefined ? new Date(Date.parse(start) + 600_000).toISOString() : o.end, o.end === null ? null : 'completed', o.cost]);
  },
  async done(w: BoardWorld, card: BoardCard, at: string): Promise<void> {
    await (await w.app.services.board.db.open()).run("UPDATE board_card SET status = 'done', done_by = 'person', done_at = $2 WHERE id = $1", [card.id, at]);
  },
  async assign(w: BoardWorld, card: BoardCard, profileId: string): Promise<void> {
    await (await w.app.services.board.db.open()).run('UPDATE board_card SET assignee = $2 WHERE id = $1', [card.id, JSON.stringify({ kind: 'agent', profileId })]);
  },
};

export const workPath = (w: BoardWorld, p: string) => `/api/projects/${w.projectId}/work${p}`;
