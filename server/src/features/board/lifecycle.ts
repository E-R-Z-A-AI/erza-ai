import type { BoardActor, BoardCard, CardStatus } from '../../../../contracts/board.ts';
import { HttpError } from '../../shared/http.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';
import { recordActivity } from './activity.ts';
import type { CardContext } from './context.ts';
import { positionFor } from './position.ts';
import { fetchCard } from './read.ts';
import { readyAfter } from './waiting.ts';
import { linkRun, type RunLink } from './runs.ts';

interface Placement { beforeId?: string; reason?: string | null; done?: boolean; note?: string }

// Status changes only: where a card sits and who put it there. Done is written by markDone alone.
export class Lifecycle {
  private readonly ctx: CardContext;
  constructor(ctx: CardContext) { this.ctx = ctx; }

  async place(tx: Database, scope: Scope, card: BoardCard, to: CardStatus, o: Placement, actor: BoardActor): Promise<void> {
    const position = await positionFor(tx, scope, card.projectId, to, o.beforeId, card.id, { step: this.ctx.cfg.boardPositionStep, minGap: this.ctx.cfg.boardPositionMinGap });
    const now = new Date().toISOString();
    await tx.run('UPDATE board_card SET status = $2, position = $3, blocked_reason = $4, done_by = $5, done_at = $6, version = version + 1, updated_at = $7 WHERE id = $1',
      [card.id, to, position, to === 'blocked' ? o.reason ?? null : null, o.done ? 'person' : null, o.done ? now : null, now]);
    if (to !== card.status) await recordActivity(tx, card.id, actor, 'status', null, { from: card.status, to, ...(o.note ? { note: o.note } : {}) });
  }

  private async run(scope: Scope, projectId: string, id: string, work: (tx: Database, card: BoardCard) => Promise<BoardCard | null>, by?: BoardActor): Promise<BoardCard> {
    await this.ctx.db.guard(projectId);
    const db = await this.ctx.db.open();
    let before: CardStatus | null = null;
    const next = await db.transaction(async (tx) => {
      const card = await fetchCard(tx, scope, projectId, id);
      if (!card) throw new HttpError('No such card in this project.', 404);
      before = card.status;
      return (await work(tx, card)) ?? (await fetchCard(tx, scope, projectId, id))!;
    });
    await this.ctx.changed(next, by?.kind ?? 'app', next.status !== before);
    return next;
  }

  move(scope: Scope, projectId: string, id: string, to: { status: CardStatus; beforeId?: string }, by: BoardActor): Promise<BoardCard> {
    return this.run(scope, projectId, id, async (tx, card) => {
      const staying = to.status === card.status;
      if (to.status === 'done' && !staying) throw new HttpError('Done is the person\'s own step: use Mark done.');
      if (to.status === 'in_review' && !staying && card.kind === 'epic') throw new HttpError('An epic is a goal, not work: it has no review. Close it when its cards are done.', 409);
      if (to.status === 'in_progress' && !staying) throw new HttpError('Only Start puts a card in progress.', 409);
      await this.place(tx, scope, card, to.status, { ...(to.beforeId ? { beforeId: to.beforeId } : {}), reason: card.blockedReason, done: staying && card.status === 'done' }, by);
      return null;
    }, by);
  }

  // from: the move applies only while the card is still there, checked inside the transaction, so a done made meanwhile stands.
  settle(scope: Scope, projectId: string, id: string, to: 'in_progress' | 'in_review' | 'blocked' | 'todo' | 'backlog', reason: string | null, from?: CardStatus): Promise<BoardCard> {
    if ((to as string) === 'done') throw new HttpError('The system never marks a card done.');
    return this.run(scope, projectId, id, async (tx, card) => {
      if (from && card.status !== from) return card;
      await this.place(tx, scope, card, to, { reason }, { kind: 'app' });
      return null;
    });
  }

  // A session started on the card: linked and in progress in one step, after the card is known to exist.
  attach(scope: Scope, projectId: string, id: string, run: RunLink): Promise<BoardCard> {
    return this.run(scope, projectId, id, async (tx, card) => {
      await linkRun(tx, card.id, run);
      await this.place(tx, scope, card, 'in_progress', {}, { kind: 'app' });
      return null;
    });
  }

  markDone(scope: Scope, projectId: string, id: string, by: { kind: 'person' }, label?: string): Promise<BoardCard> {
    if (by.kind !== 'person') throw new HttpError('Only the person marks a card done.', 403);
    return this.run(scope, projectId, id, async (tx, card) => {
      await this.place(tx, scope, card, 'done', { done: true }, by);
      for (const waiting of await readyAfter(tx, scope, card.id)) {
        const next = (await fetchCard(tx, scope, projectId, waiting))!;
        await this.place(tx, scope, next, 'todo', { note: `Ready again: ${label ?? `card ${card.number}`} is done` }, { kind: 'app' });
      }
      return null;
    }, by);
  }
}
