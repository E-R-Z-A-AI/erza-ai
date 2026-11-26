import { randomUUID } from 'node:crypto';
import type { BoardProposal, NewProposal, ProposalKind, ProposalState } from '../../../../contracts/board-proposals.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { DAY_MS } from '../../shared/time.ts';
import type { Scope } from '../access/index.ts';
import type { BoardDb } from './db.ts';
import { json } from './rows.ts';

// What ERZA's smart code receives: it can add a proposal and nothing else.
export interface ProposalSink { propose<K extends ProposalKind>(p: NewProposal<K>): Promise<BoardProposal<K> | null> }

interface ProposalRow {
  id: string; project_id: string; card_id: string | null; kind: ProposalKind; payload: unknown; reason: string; evidence: unknown;
  state: ProposalState; created_at: string; decided_at: string | null; dedupe_key: string; basis_version: number | null;
}
const toProposal = (r: ProposalRow): BoardProposal => ({
  id: r.id, projectId: r.project_id, cardId: r.card_id, kind: r.kind, payload: json(r.payload), reason: r.reason, evidence: json(r.evidence),
  state: r.state, createdAt: r.created_at, decidedAt: r.decided_at, dedupeKey: r.dedupe_key, basis: { cardVersion: r.basis_version },
});

export class ProposalStore {
  private readonly db: BoardDb;
  private readonly cfg: Pick<BoardConfig, 'boardSmart' | 'boardProposalOpenMax' | 'boardProposalTtlDays'>;
  private readonly scope: Scope;
  private readonly changed: (projectId: string) => void;

  constructor(db: BoardDb, cfg: ProposalStore['cfg'], scope: Scope, changed: (projectId: string) => void) {
    this.db = db;
    this.cfg = cfg;
    this.scope = scope;
    this.changed = changed;
  }

  // null: smart is off, the key is open or was dismissed, or the project already holds the most open proposals.
  readonly sink: ProposalSink = {
    propose: async <K extends ProposalKind>(p: NewProposal<K>): Promise<BoardProposal<K> | null> => {
      if (!this.cfg.boardSmart || (await this.db.isRefused(p.projectId))) return null;
      await this.expire(p.projectId);
      const db = await this.db.open();
      const made = await db.transaction(async (tx) => {
        const seen = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM board_proposal WHERE dedupe_key = $1 AND state IN ('open', 'dismissed')", [p.dedupeKey]);
        if (Number(seen[0]?.n ?? 0) > 0) return null;
        const open = await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM board_proposal WHERE project_id = $1 AND state = 'open'", [p.projectId]);
        if (Number(open[0]?.n ?? 0) >= this.cfg.boardProposalOpenMax) return null;
        const row: BoardProposal<K> = { ...p, id: randomUUID(), state: 'open', createdAt: new Date().toISOString(), decidedAt: null };
        await tx.run(`INSERT INTO board_proposal (id, project_id, card_id, kind, payload, reason, evidence, state, created_at, decided_at, dedupe_key, basis_version, scope_kind, scope_id)
          VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, 'open', $8, NULL, $9, $10, $11, $12)`,
        [row.id, row.projectId, row.cardId, row.kind, JSON.stringify(row.payload), row.reason, JSON.stringify(row.evidence), row.createdAt, row.dedupeKey, row.basis.cardVersion, this.scope.kind, this.scope.id]);
        return row;
      });
      if (made) this.changed(p.projectId);
      return made;
    },
  };

  async list(scope: Scope, projectId: string, state?: ProposalState): Promise<BoardProposal[]> {
    await this.expire(projectId);
    const rows = await (await this.db.open()).query<ProposalRow>(
      `SELECT * FROM board_proposal WHERE project_id = $1 AND scope_kind = $2 AND scope_id = $3 ${state ? 'AND state = $4' : ''} ORDER BY created_at DESC, id`,
      state ? [projectId, scope.kind, scope.id, state] : [projectId, scope.kind, scope.id]);
    return rows.map(toProposal);
  }

  async get(scope: Scope, projectId: string, id: string): Promise<BoardProposal | null> {
    await this.expire(projectId);
    const row = (await (await this.db.open()).query<ProposalRow>('SELECT * FROM board_proposal WHERE id = $1 AND project_id = $2 AND scope_kind = $3 AND scope_id = $4', [id, projectId, scope.kind, scope.id]))[0];
    return row ? toProposal(row) : null;
  }

  async hasOpen(projectId: string, kind: ProposalKind, cardId?: string): Promise<boolean> {
    const rows = await (await this.db.open()).query<{ n: number }>(
      `SELECT count(*)::int AS n FROM board_proposal WHERE project_id = $1 AND kind = $2 AND state = 'open' ${cardId ? 'AND card_id = $3' : ''}`, cardId ? [projectId, kind, cardId] : [projectId, kind]);
    return Number(rows[0]?.n ?? 0) > 0;
  }

  // Only an open proposal moves on, so two clicks cannot apply it twice.
  async close(projectId: string, id: string, state: Exclude<ProposalState, 'open'>): Promise<boolean> {
    const rows = await (await this.db.open()).query<{ id: string }>("UPDATE board_proposal SET state = $3, decided_at = $4 WHERE id = $1 AND project_id = $2 AND state = 'open' RETURNING id", [id, projectId, state, new Date().toISOString()]);
    if (rows.length) this.changed(projectId);
    return rows.length > 0;
  }

  // The writer's second pass replaces the questions with the draft on the same proposal.
  async replacePayload(projectId: string, id: string, payload: unknown, basis: number | null): Promise<void> {
    await (await this.db.open()).run("UPDATE board_proposal SET payload = $3::jsonb, basis_version = $4 WHERE id = $1 AND project_id = $2 AND state = 'open'", [id, projectId, JSON.stringify(payload), basis]);
    this.changed(projectId);
  }

  async openEverywhere(): Promise<BoardProposal[]> {
    const rows = await (await this.db.open()).query<ProposalRow>("SELECT * FROM board_proposal WHERE state = 'open' AND scope_kind = $1 AND scope_id = $2 ORDER BY created_at DESC", [this.scope.kind, this.scope.id]);
    const cutoff = Date.now() - this.cfg.boardProposalTtlDays * DAY_MS;
    return rows.map(toProposal).filter((p) => new Date(p.createdAt).getTime() >= cutoff);
  }

  private async expire(projectId: string): Promise<void> {
    const cutoff = new Date(Date.now() - this.cfg.boardProposalTtlDays * DAY_MS).toISOString();
    const db = await this.db.open();
    await db.run("UPDATE board_proposal SET state = 'expired', decided_at = $3 WHERE project_id = $1 AND state = 'open' AND created_at < $2", [projectId, cutoff, new Date().toISOString()]);
    // A proposal about a card that has since changed or gone no longer holds, so it leaves the list instead of waiting for a click.
    await db.run(`UPDATE board_proposal SET state = 'stale', decided_at = $2 WHERE project_id = $1 AND state = 'open' AND card_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM board_card c WHERE c.id = board_proposal.card_id AND (board_proposal.basis_version IS NULL OR c.version = board_proposal.basis_version))`, [projectId, new Date().toISOString()]);
  }
}
