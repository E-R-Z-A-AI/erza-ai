import type { GateChecker, GateReason } from '../../../../contracts/agile.ts';
import type { BoardCard, BoardCardRow, ProjectItem } from '../../../../contracts/board.ts';
import { PERSONAL_SCOPE } from '../access/index.ts';
import type { BoardDb } from './db.ts';
import { workRecords, type WorkRecord } from './history.ts';
import { itemsOf } from './items.ts';
import { everyCard, everyFullCard, fetchCard } from './read.ts';
import { json } from './rows.ts';

export interface GateInputs { card: BoardCard; sessionId: string | null; checker: GateChecker | null }
// since: when the card last changed, which is when it reached review or began running.
export interface CapacityInputs { inReview: { cardId: string; since: string }[]; running: { cardId: string; sessionId: string | null; since: string; budgetUsd: number | null; spentUsd: number }[] }
export interface RollupInputs { epic: BoardCard; children: BoardCardRow[]; runs: { costUsd: number | null }[] }

// What the other features read of the board, so none of them opens its store.
export class BoardReader {
  private readonly db: BoardDb;
  constructor(db: BoardDb) { this.db = db; }

  async openCount(projectId: string): Promise<number> {
    return Number((await (await this.db.open()).query<{ n: number }>("SELECT count(*)::int AS n FROM board_card WHERE project_id = $1 AND status <> 'done'", [projectId]))[0]?.n ?? 0);
  }

  async openTexts(projectId: string, limit: number): Promise<string[]> {
    return (await (await this.db.open()).query<{ title: string }>("SELECT title FROM board_card WHERE project_id = $1 AND status <> 'done' ORDER BY position, number LIMIT $2", [projectId, limit])).map((r) => r.title);
  }

  async epicIds(projectId: string): Promise<string[]> {
    return (await (await this.db.open()).query<{ id: string }>("SELECT id FROM board_card WHERE project_id = $1 AND kind = 'epic' ORDER BY number", [projectId])).map((r) => r.id);
  }

  // The epic's cards, and the runs of those cards and of their sub-tasks.
  async rollupInputs(projectId: string, epicId: string): Promise<RollupInputs | null> {
    const db = await this.db.open();
    const epic = await fetchCard(db, PERSONAL_SCOPE, projectId, epicId);
    if (!epic || epic.kind !== 'epic') return null;
    const all = await everyCard(db, PERSONAL_SCOPE, projectId);
    const children = all.filter((c) => c.parentId === epicId);
    const ids = new Set([...children.map((c) => c.id), ...all.filter((c) => children.some((p) => p.id === c.parentId)).map((c) => c.id)]);
    const runs = (await db.query<{ cost_usd: number | null }>('SELECT r.cost_usd FROM board_run r WHERE r.card_id = ANY($1::text[])', [[...ids]])).map((r) => ({ costUsd: r.cost_usd }));
    const checks = await db.query<{ cost: number | null }>("SELECT (checker->>'costUsd')::float8 AS cost FROM board_gate WHERE card_id = ANY($1::text[]) AND checker IS NOT NULL AND checker->>'costUsd' IS NOT NULL", [[...ids]]);
    return { epic, children, runs: [...runs, ...checks.map((c) => ({ costUsd: c.cost }))] };
  }

  async capacityInputs(projectId: string): Promise<CapacityInputs> {
    const db = await this.db.open();
    const rows = await db.query<{ id: string; status: string; updated_at: string; budget_usd: number | null; last: string | null; spent: number }>(
      `SELECT c.id, c.status, c.updated_at, c.budget_usd, (SELECT r.session_id FROM board_run r WHERE r.card_id = c.id ORDER BY r.seq DESC LIMIT 1) AS last,
        COALESCE((SELECT SUM(r.cost_usd) FROM board_run r WHERE r.card_id = c.id), 0)::float8 AS spent
       FROM board_card c WHERE c.project_id = $1 AND c.kind = 'card' AND c.status IN ('in_review', 'in_progress')`, [projectId]);
    return {
      inReview: rows.filter((r) => r.status === 'in_review').map((r) => ({ cardId: r.id, since: r.updated_at })),
      running: rows.filter((r) => r.status === 'in_progress').map((r) => ({ cardId: r.id, sessionId: r.last, since: r.updated_at, budgetUsd: r.budget_usd, spentUsd: Number(r.spent) })),
    };
  }

  // The card, its latest session, and the check last run for that session.
  async gateInputs(projectId: string, cardId: string): Promise<GateInputs | null> {
    const db = await this.db.open();
    const card = await fetchCard(db, PERSONAL_SCOPE, projectId, cardId);
    if (!card) return null;
    const sessionId = card.sessionIds.at(-1) ?? null;
    const row = sessionId ? (await db.query<{ checker: unknown }>('SELECT checker FROM board_gate WHERE card_id = $1 AND session_id = $2', [cardId, sessionId]))[0] : undefined;
    return { card, sessionId, checker: row?.checker ? json<GateChecker>(row.checker) : null };
  }

  // Open cards whose latest gate holds a reason no person can override, with that reason.
  async stoppedCards(projectId: string): Promise<{ cardId: string; text: string }[]> {
    const rows = await (await this.db.open()).query<{ card_id: string; reasons: unknown }>(
      `SELECT DISTINCT ON (g.card_id) g.card_id, g.reasons FROM board_gate g JOIN board_card c ON c.id = g.card_id
       WHERE c.project_id = $1 AND c.status IN ('in_progress', 'in_review') AND g.state = 'blocked' ORDER BY g.card_id, g.built_at DESC`, [projectId]);
    return rows.flatMap((r) => { const first = json<GateReason[]>(r.reasons).find((x) => !x.overridable); return first ? [{ cardId: r.card_id, text: first.text }] : []; });
  }

  async work(projectId: string, only?: readonly string[]): Promise<WorkRecord[]> { return workRecords(await this.db.open(), projectId, only); }

  // Each card's estimate changes in order, from the activity the estimate service writes when a person sets one.
  async estimateTrail(projectId: string): Promise<Map<string, { at: string; usd: number }[]>> {
    const rows = await (await this.db.open()).query<{ card_id: string; at: string; data: unknown }>(
      "SELECT a.card_id, a.at, a.data FROM board_activity a JOIN board_card c ON c.id = a.card_id WHERE c.project_id = $1 AND a.kind = 'field' AND a.data->>'field' = 'estimate' ORDER BY a.at, a.id", [projectId]);
    const out = new Map<string, { at: string; usd: number }[]>();
    for (const r of rows) {
      const usd = Number(json<{ to: number | null }>(r.data).to);
      if (Number.isFinite(usd)) out.set(r.card_id, [...(out.get(r.card_id) ?? []), { at: r.at, usd }]);
    }
    return out;
  }

  async cards(projectId: string): Promise<BoardCard[]> { return everyFullCard(await this.db.open(), PERSONAL_SCOPE, projectId); }

  async items(projectId: string): Promise<ProjectItem[]> { return itemsOf(await this.db.open(), projectId); }
}
