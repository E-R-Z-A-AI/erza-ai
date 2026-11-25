import type { BoardCard, CardAssignee } from '../../../../contracts/board.ts';
import type { SessionStatus, SessionSummary } from '../../../../contracts/sessions.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import type { Scope } from '../access/index.ts';
import type { AppEvent } from '../events/index.ts';
import type { Board } from './service.ts';
import { agentProposal, ALL_LABELS, assigneeKey, bestFit, type FitOutcome, type FitRow } from './smart/fit.ts';
import { suggestNext } from './smart/next.ts';
import { blockProposal } from './smart/stuck.ts';

export interface SmartWatchDeps {
  board: Board;
  scope: Scope;
  config: BoardConfig;
  on: (listener: (event: AppEvent) => void) => () => void;
  active: (sessionId: string) => boolean;
  session: (sessionId: string) => SessionSummary | undefined;
  // False while no structured store exists, so a quiet install never creates one.
  ready: () => boolean;
}

const BLOCKED_ENDS: readonly SessionStatus[] = ['failed', 'limited', 'interrupted'];

// The proposals ERZA makes on its own (stuck, next card, who fits) and the counts it learns from. It only proposes.
export class SmartWatch {
  private readonly d: SmartWatchDeps;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(d: SmartWatchDeps) {
    this.d = d;
    d.on((e) => {
      if (!this.d.config.boardSmart || !this.d.ready()) return;
      if (e.name === 'board-card-changed' && e.status === 'done') void this.done(e.projectId, e.cardId).catch(() => {});
      if (e.name === 'session-settled') void this.settled(e.sessionId, e.status).catch(() => {});
    });
  }

  start(): void {
    if (this.timer || !this.d.config.boardSmart) return;
    this.timer = setInterval(() => { if (this.d.ready()) void this.sweep().catch(() => {}); }, this.d.config.boardProgressMs);
    this.timer.unref?.();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  // Running cards whose session has shown nothing for too long.
  async sweep(now = Date.now()): Promise<number> {
    const { board, config } = this.d;
    const rows = await (await board.db.open()).query<{ id: string; project_id: string; last: string | null }>(
      "SELECT c.id, c.project_id, (SELECT r.session_id FROM board_run r WHERE r.card_id = c.id ORDER BY r.seq DESC LIMIT 1) AS last FROM board_card c WHERE c.status = 'in_progress'");
    let made = 0;
    for (const r of rows) {
      const s = r.last ? this.d.session(r.last) : undefined;
      if (!s || !this.d.active(s.id) || s.status === 'awaiting-approval') continue;
      const card = await board.cards.get(this.d.scope, r.project_id, r.id);
      const p = card && blockProposal(card, { sessionId: s.id, lastEventAt: s.updatedAt, ended: false, failure: null }, now, config.boardStuckMinutes);
      if (p && (await board.proposals.sink.propose(p))) made++;
    }
    return made;
  }

  private async settled(sessionId: string, status: SessionStatus): Promise<void> {
    const { board } = this.d;
    const found = await board.runs.cardOf(sessionId);
    if (!found?.latest) return;
    const card = await board.cards.get(this.d.scope, found.projectId, found.cardId);
    if (!card || card.status === 'done') return;
    if (BLOCKED_ENDS.includes(status)) await this.learn(card, await this.runAssignee(card, sessionId), 'blocked');
    const s = this.d.session(sessionId);
    const p = blockProposal(card, { sessionId, lastEventAt: s?.updatedAt ?? new Date().toISOString(), ended: true, failure: s?.failure ?? null }, Date.now(), this.d.config.boardStuckMinutes);
    if (p) await board.proposals.sink.propose(p);
  }

  private async done(projectId: string, cardId: string): Promise<void> {
    const { board, config } = this.d;
    const card = await board.cards.get(this.d.scope, projectId, cardId);
    if (card?.sessionIds.length) await this.learn(card, await this.runAssignee(card, card.sessionIds.at(-1)!), 'approved');
    if (await board.proposals.hasOpen(projectId, 'suggest-next')) return;
    const next = suggestNext(await board.cards.byProject(this.d.scope, projectId), this.d.active);
    if (!next || !(await board.proposals.sink.propose(next))) return;
    const target = await board.cards.get(this.d.scope, projectId, next.cardId!);
    if (!target || target.assignee) return;
    const fit = bestFit(await this.fitRows(projectId), target.labels, config.boardFitMinReviews, config.boardFitMinRate);
    if (fit) await board.proposals.sink.propose(agentProposal(target, fit));
  }

  private async runAssignee(card: BoardCard, sessionId: string): Promise<CardAssignee | null> {
    return (await this.d.board.runs.runs(card.id)).find((r) => r.sessionId === sessionId)?.assignee ?? card.assignee;
  }

  async learn(card: Pick<BoardCard, 'projectId' | 'labels'>, assignee: CardAssignee | null, outcome: FitOutcome): Promise<void> {
    const key = assigneeKey(assignee);
    if (!key) return;
    const db = await this.d.board.db.open();
    for (const label of [ALL_LABELS, ...card.labels]) {
      await db.run(`INSERT INTO board_agent_fit (project_id, assignee_key, label, ${outcome}) VALUES ($1, $2, $3, 1)
        ON CONFLICT (project_id, assignee_key, label) DO UPDATE SET ${outcome} = board_agent_fit.${outcome} + 1`, [card.projectId, key, label]);
    }
  }

  async fitRows(projectId: string): Promise<FitRow[]> {
    const rows = await (await this.d.board.db.open()).query<{ assignee_key: string; label: string; approved: number; changes: number; blocked: number }>(
      'SELECT assignee_key, label, approved, changes, blocked FROM board_agent_fit WHERE project_id = $1', [projectId]);
    return rows.map((r) => ({ assigneeKey: r.assignee_key, label: r.label, approved: Number(r.approved), changes: Number(r.changes), blocked: Number(r.blocked) }));
  }
}
