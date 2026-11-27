import { randomUUID } from 'node:crypto';
import type { BoardActor, BoardCard, BoardCardPatch, BoardCardRow, BoardListResponse, BoardQuery, CardKind, CardLinks, CardStatus, Criterion, NewCard } from '../../../../contracts/board.ts';
import { HttpError } from '../../shared/http.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';
import { recordActivity } from './activity.ts';
import type { CardContext } from './context.ts';
import { checkBlockers, checkParent, type CardRef } from './dependencies.ts';
import { Lifecycle } from './lifecycle.ts';
import { positionFor } from './position.ts';
import { everyCard, fetchCard, listCards } from './read.ts';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const linkKey = (l: CardLinks) => [l.files, l.branch, l.task, l.spec];
const asJson = (v: unknown) => (v === null ? null : JSON.stringify(v));

export const refs = async (tx: Database, scope: Scope, ids: string[]): Promise<CardRef[]> =>
  (await tx.query<{ id: string; project_id: string; parent_id: string | null; kind: CardKind; parent_kind: CardKind | null }>('SELECT c.id, c.project_id, c.parent_id, c.kind, (SELECT p.kind FROM board_card p WHERE p.id = c.parent_id) AS parent_kind FROM board_card c WHERE c.id = ANY($1::text[]) AND c.scope_kind = $2 AND c.scope_id = $3', [ids, scope.kind, scope.id]))
    .map((r) => ({ id: r.id, projectId: r.project_id, parentId: r.parent_id, kind: r.kind, parentKind: r.parent_kind }));

export async function edgesOf(tx: Database, projectId: string): Promise<Map<string, string[]>> {
  const rows = await tx.query<{ card_id: string; blocked_by: string }>('SELECT d.card_id, d.blocked_by FROM board_dependency d JOIN board_card c ON c.id = d.card_id WHERE c.project_id = $1', [projectId]);
  const edges = new Map<string, string[]>();
  for (const r of rows) edges.set(r.card_id, [...(edges.get(r.card_id) ?? []), r.blocked_by]);
  return edges;
}

export class CardStore {
  private readonly ctx: CardContext;
  readonly lifecycle: Lifecycle;

  constructor(ctx: CardContext) {
    this.ctx = ctx;
    this.lifecycle = new Lifecycle(ctx);
  }

  async get(scope: Scope, projectId: string, id: string): Promise<BoardCard | null> { return fetchCard(await this.ctx.db.open(), scope, projectId, id); }
  async list(scope: Scope, projectId: string, q: BoardQuery): Promise<BoardListResponse> { return listCards(await this.ctx.db.open(), scope, projectId, q, this.ctx.cfg.boardPage); }
  async byProject(scope: Scope, projectId: string): Promise<BoardCardRow[]> { return everyCard(await this.ctx.db.open(), scope, projectId); }

  async detailRows(scope: Scope, projectId: string, ids: string[]): Promise<BoardCardRow[]> {
    if (!ids.length) return [];
    const wanted = new Set(ids);
    return (await this.byProject(scope, projectId)).filter((r) => wanted.has(r.id));
  }

  async create(scope: Scope, projectId: string, input: NewCard, by: BoardActor): Promise<BoardCard> {
    await this.ctx.db.guard(projectId);
    const db = await this.ctx.db.open();
    const created = await db.transaction((tx) => this.insertIn(tx, scope, projectId, input, by));
    await this.ctx.changed(created, by.kind, true);
    return created;
  }

  async insertIn(tx: Database, scope: Scope, projectId: string, input: NewCard, by: BoardActor): Promise<BoardCard> {
    const { cfg } = this.ctx;
    const status: CardStatus = input.status ?? 'todo';
    const kind: CardKind = input.kind ?? 'card';
    if (kind === 'epic' && (input.assignee || input.budgetUsd != null)) throw new HttpError('An epic has no assignee and no budget: those belong to its cards.');
    if (status === 'in_progress') throw new HttpError('Only Start puts a card in progress.', 409);
    const held = Number((await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM board_card WHERE project_id = $1', [projectId]))[0]?.n ?? 0);
    if (held >= cfg.boardCardLimit) throw new HttpError(`A board holds at most ${cfg.boardCardLimit} cards; remove finished ones first.`, 409);
    const id = randomUUID();
    const blockedBy = input.blockedBy ?? [];
    if (blockedBy.length) checkBlockers({ id, projectId, parentId: null }, await refs(tx, scope, blockedBy), blockedBy, await edgesOf(tx, projectId), cfg.boardBlockersMax);
    if (input.parentId) checkParent({ id, projectId, parentId: null, kind, hasChildren: false }, (await refs(tx, scope, [input.parentId]))[0]);
    const number = (await tx.query<{ last_number: number }>('INSERT INTO board_counter (project_id, last_number, scope_kind, scope_id) VALUES ($1, 1, $2, $3) ON CONFLICT (project_id) DO UPDATE SET last_number = board_counter.last_number + 1 RETURNING last_number', [projectId, scope.kind, scope.id]))[0].last_number;
    const position = await positionFor(tx, scope, projectId, status, undefined, null, { step: cfg.boardPositionStep, minGap: cfg.boardPositionMinGap });
    const now = new Date().toISOString();
    await tx.run(`INSERT INTO board_card (id, project_id, number, title, description, status, priority, labels, assignee, criteria, links, parent_id, budget_usd, position, created_at, updated_at, scope_kind, scope_id, kind, done_when, non_code)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $15, $16, $17, $18, $19, $20)`,
    [id, projectId, number, input.title, input.description ?? '', status, input.priority ?? 'none', JSON.stringify(input.labels ?? []), asJson(input.assignee ?? null),
      JSON.stringify((input.criteria ?? []) as Criterion[]), JSON.stringify({ files: input.links?.files ?? [], branch: input.links?.branch ?? null, task: input.links?.task ?? null, spec: input.links?.spec ?? null }), input.parentId ?? null, input.budgetUsd ?? null, position, now, scope.kind, scope.id, kind, input.doneWhen ?? null, input.nonCode ?? false]);
    for (const b of blockedBy) await tx.run('INSERT INTO board_dependency (card_id, blocked_by) VALUES ($1, $2)', [id, b]);
    await recordActivity(tx, id, by, 'status', null, { from: null, to: status });
    return (await fetchCard(tx, scope, projectId, id))!;
  }

  // Adds each blocker the dependency rules allow and returns the ones they refuse.
  async linkBlockers(tx: Database, scope: Scope, projectId: string, id: string, wanted: string[]): Promise<string[]> {
    const skipped: string[] = [];
    for (const b of wanted) {
      const edges = await edgesOf(tx, projectId);
      const have = edges.get(id) ?? [];
      if (have.includes(b)) continue;
      try { checkBlockers({ id, projectId, parentId: null }, await refs(tx, scope, [b]), [...have, b], edges, this.ctx.cfg.boardBlockersMax); } catch (e) { if (e instanceof HttpError) { skipped.push(b); continue; } throw e; }
      await tx.run('INSERT INTO board_dependency (card_id, blocked_by) VALUES ($1, $2)', [id, b]);
    }
    return skipped;
  }

  async update(scope: Scope, projectId: string, id: string, patch: BoardCardPatch, by: BoardActor): Promise<BoardCard> {
    await this.ctx.db.guard(projectId);
    const { cfg } = this.ctx;
    const db = await this.ctx.db.open();
    let before: CardStatus | null = null;
    const next = await db.transaction(async (tx) => {
      const card = await fetchCard(tx, scope, projectId, id);
      if (!card) throw new HttpError('No such card in this project.', 404);
      before = card.status;
      if (card.version !== patch.version) throw new HttpError('This card changed since you opened it. Reload it and try again.', 409);
      const sets: string[] = [];
      const params: unknown[] = [id];
      const changed: string[] = [];
      const set = (column: string, field: string, value: unknown, cast = '') => { params.push(value); sets.push(`${column} = $${params.length}${cast}`); changed.push(field); };
      if (patch.title !== undefined && patch.title !== card.title) set('title', 'title', patch.title);
      if (patch.description !== undefined && patch.description !== card.description) set('description', 'description', patch.description);
      if (patch.priority !== undefined && patch.priority !== card.priority) set('priority', 'priority', patch.priority);
      if (patch.labels !== undefined && !same(patch.labels, card.labels)) set('labels', 'labels', JSON.stringify(patch.labels), '::jsonb');
      if (card.kind === 'epic' && (patch.assignee || patch.budgetUsd != null)) throw new HttpError('An epic has no assignee and no budget: those belong to its cards.');
      if (patch.assignee !== undefined && !same(patch.assignee, card.assignee)) set('assignee', 'assignee', asJson(patch.assignee), '::jsonb');
      const links = patch.links && { ...patch.links, task: patch.links.task === undefined ? card.links.task : patch.links.task, spec: patch.links.spec === undefined ? card.links.spec : patch.links.spec };
      if (links && !same(linkKey(links), linkKey(card.links))) set('links', 'links', JSON.stringify(links), '::jsonb');
      if (patch.budgetUsd !== undefined && patch.budgetUsd !== card.budgetUsd) set('budget_usd', 'budget', patch.budgetUsd);
      if (patch.doneWhen !== undefined && patch.doneWhen !== card.doneWhen) set('done_when', 'doneWhen', patch.doneWhen);
      if (patch.nonCode !== undefined && patch.nonCode !== card.nonCode) set('non_code', 'nonCode', patch.nonCode);
      if (patch.criteria !== undefined) {
        const kept = patch.criteria.map((c) => { const before = card.criteria.find((o) => o.id === c.id); return { ...(before && before.state === c.state ? { ...c, setBy: before.setBy } : c), ...(before?.waived ? { waived: before.waived } : {}), ...(before?.command && c.command === undefined ? { command: before.command } : {}) }; });
        if (!same(kept, card.criteria)) set('criteria', 'criteria', JSON.stringify(kept), '::jsonb');
      }
      if (patch.parentId !== undefined && patch.parentId !== card.parentId) {
        if (patch.parentId) {
          const hasChildren = Number((await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM board_card WHERE parent_id = $1', [id]))[0].n) > 0;
          checkParent({ id, projectId, parentId: card.parentId, kind: card.kind, hasChildren }, (await refs(tx, scope, [patch.parentId]))[0]);
        }
        set('parent_id', 'parent', patch.parentId);
      }
      if (patch.blockedBy !== undefined && !same([...patch.blockedBy].sort(), [...card.blockedBy].sort())) {
        checkBlockers({ id, projectId, parentId: card.parentId }, await refs(tx, scope, patch.blockedBy), patch.blockedBy, await edgesOf(tx, projectId), cfg.boardBlockersMax);
        await tx.run('DELETE FROM board_dependency WHERE card_id = $1', [id]);
        for (const b of patch.blockedBy) await tx.run('INSERT INTO board_dependency (card_id, blocked_by) VALUES ($1, $2)', [id, b]);
        changed.push('blockedBy');
      }
      sets.push('version = version + 1', `updated_at = $${params.push(new Date().toISOString())}`);
      const guarded = (await tx.run(`UPDATE board_card SET ${sets.join(', ')} WHERE id = $1 AND version = ${'$' + params.push(card.version)}`, params)).changes;
      if (guarded === 0) throw new HttpError('This card changed since you opened it. Reload it and try again.', 409);
      for (const field of changed) await recordActivity(tx, id, by, 'field', null, { field });
      if (patch.status !== undefined && patch.status !== card.status) await this.lifecycle.place(tx, scope, card, patch.status, { reason: card.blockedReason }, by);
      return (await fetchCard(tx, scope, projectId, id))!;
    });
    await this.ctx.changed(next, by.kind, patch.status !== undefined && next.status !== before);
    return next;
  }

  // A person's reason to set one criterion aside for the gate; its state stays as it was.
  async waive(scope: Scope, projectId: string, id: string, criterionId: string, reason: string, by: BoardActor): Promise<BoardCard> {
    await this.ctx.db.guard(projectId);
    const db = await this.ctx.db.open();
    const next = await db.transaction(async (tx) => {
      const card = await fetchCard(tx, scope, projectId, id);
      if (!card) throw new HttpError('No such card in this project.', 404);
      if (!card.criteria.some((c) => c.id === criterionId)) throw new HttpError('No such criterion on this card.', 404);
      const criteria = card.criteria.map((c) => (c.id === criterionId ? { ...c, waived: { reason, at: new Date().toISOString() } } : c));
      await tx.run('UPDATE board_card SET criteria = $2::jsonb, version = version + 1, updated_at = $3 WHERE id = $1', [id, JSON.stringify(criteria), new Date().toISOString()]);
      await recordActivity(tx, id, by, 'field', null, { field: 'criteria', waived: criterionId, reason });
      return (await fetchCard(tx, scope, projectId, id))!;
    });
    await this.ctx.changed(next);
    return next;
  }

  move(...args: Parameters<Lifecycle['move']>): ReturnType<Lifecycle['move']> { return this.lifecycle.move(...args); }
  settle(...args: Parameters<Lifecycle['settle']>): ReturnType<Lifecycle['settle']> { return this.lifecycle.settle(...args); }
  attach(...args: Parameters<Lifecycle['attach']>): ReturnType<Lifecycle['attach']> { return this.lifecycle.attach(...args); }
  markDone(...args: Parameters<Lifecycle['markDone']>): ReturnType<Lifecycle['markDone']> { return this.lifecycle.markDone(...args); }

  async remove(scope: Scope, projectId: string, id: string, confirmDependents = false): Promise<void> {
    await this.ctx.db.guard(projectId);
    const db = await this.ctx.db.open();
    await db.transaction(async (tx) => {
      const card = await fetchCard(tx, scope, projectId, id);
      if (!card) throw new HttpError('No such card in this project.', 404);
      if (card.sessionIds.some((s) => this.ctx.active(s))) throw new HttpError('A session is working on this card. Stop it first.', 409);
      if (card.kind === 'epic' && Number((await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM board_card WHERE parent_id = $1', [id]))[0].n) > 0) throw new HttpError('This epic still has cards. Move or remove them first.', 409);
      const waiting = Number((await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM board_dependency d JOIN board_card w ON w.id = d.card_id WHERE d.blocked_by = $1 AND w.status <> 'done'", [id]))[0].n);
      if (waiting && !confirmDependents) throw new HttpError(`${waiting} card${waiting === 1 ? ' waits' : 's wait'} for this one. Removing it frees them to start. Remove it anyway?`, 409, 'has-dependents');
      await tx.run('UPDATE board_card SET parent_id = NULL WHERE parent_id = $1', [id]);
      await tx.run('DELETE FROM board_card WHERE id = $1', [id]);
      if (card.links.task) await tx.run('INSERT INTO board_kit_removed (project_id, task) VALUES ($1, $2) ON CONFLICT DO NOTHING', [projectId, card.links.task]);
    });
    await this.ctx.removed(projectId, id);
  }
}
