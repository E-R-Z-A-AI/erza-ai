import { randomUUID } from 'node:crypto';
import type { Iteration, IterationChange, IterationState } from '../../../../../contracts/iterations.ts';
import type { Database } from '../../../shared/infrastructure/database/index.ts';
import type { AgileDb } from '../db.ts';

interface Row {
  id: string; project_id: string; name: string; goal: string; starts_at: string; ends_at: string; state: IterationState;
  capacity_reviews: number; capacity_usd: number | null; committed_at: string | null; closed_at: string | null; created_at: string; version: number;
}
interface CardRowT { iteration_id: string; card_id: string; committed: boolean }

const toIteration = (r: Row, cards: CardRowT[]): Iteration => ({
  id: r.id, projectId: r.project_id, name: r.name, goal: r.goal, startsAt: r.starts_at, endsAt: r.ends_at, state: r.state,
  capacity: { reviews: r.capacity_reviews, usd: r.capacity_usd }, committedAt: r.committed_at,
  cardIds: cards.filter((c) => c.iteration_id === r.id).map((c) => c.card_id),
  committedCardIds: cards.filter((c) => c.iteration_id === r.id && c.committed).map((c) => c.card_id),
  createdAt: r.created_at, closedAt: r.closed_at, version: r.version,
});

export type Fields = Partial<Pick<Iteration, 'name' | 'goal' | 'startsAt' | 'endsAt'>> & { reviews?: number; usd?: number | null };

export class IterationStore {
  private readonly db: AgileDb;
  constructor(db: AgileDb) { this.db = db; }

  private async load(db: Database, where: string, params: unknown[]): Promise<Iteration[]> {
    const rows = await db.query<Row>(`SELECT * FROM agile_iteration WHERE ${where} ORDER BY starts_at, created_at`, params);
    if (!rows.length) return [];
    const cards = await db.query<CardRowT>('SELECT iteration_id, card_id, committed FROM agile_iteration_card WHERE iteration_id = ANY($1::text[]) ORDER BY added_at, card_id', [rows.map((r) => r.id)]);
    return rows.map((r) => toIteration(r, cards));
  }

  async list(projectId: string): Promise<Iteration[]> { return this.load(await this.db.open(), 'project_id = $1', [projectId]); }

  async get(projectId: string, id: string): Promise<Iteration | null> { return (await this.load(await this.db.open(), 'project_id = $1 AND id = $2', [projectId, id]))[0] ?? null; }

  async active(projectId: string): Promise<Iteration | null> { return (await this.load(await this.db.open(), "project_id = $1 AND state = 'active'", [projectId]))[0] ?? null; }

  async insert(it: Pick<Iteration, 'projectId' | 'name' | 'goal' | 'startsAt' | 'endsAt' | 'capacity'>, at: string): Promise<string> {
    const id = randomUUID();
    await (await this.db.open()).run(
      "INSERT INTO agile_iteration (id, project_id, name, goal, starts_at, ends_at, state, capacity_reviews, capacity_usd, created_at) VALUES ($1, $2, $3, $4, $5, $6, 'planned', $7, $8, $9)",
      [id, it.projectId, it.name, it.goal, it.startsAt, it.endsAt, it.capacity.reviews, it.capacity.usd, at]);
    return id;
  }

  // The version lock: false when someone else changed the iteration first.
  async update(id: string, version: number, f: Fields): Promise<boolean> {
    const sets: string[] = []; const params: unknown[] = [id, version];
    const set = (col: string, v: unknown) => { params.push(v); sets.push(`${col} = $${params.length}`); };
    if (f.name !== undefined) set('name', f.name);
    if (f.goal !== undefined) set('goal', f.goal);
    if (f.startsAt !== undefined) set('starts_at', f.startsAt);
    if (f.endsAt !== undefined) set('ends_at', f.endsAt);
    if (f.reviews !== undefined) set('capacity_reviews', f.reviews);
    if (f.usd !== undefined) set('capacity_usd', f.usd);
    const db = await this.db.open();
    return (await db.run(`UPDATE agile_iteration SET ${[...sets, 'version = version + 1'].join(', ')} WHERE id = $1 AND version = $2`, params)).changes === 1;
  }

  // Cards held by another open iteration, or left behind by a closed one, with the iteration holding them.
  async heldElsewhere(id: string, cardIds: string[]): Promise<{ cardId: string; state: IterationState; name: string }[]> {
    return (await (await this.db.open()).query<{ card_id: string; state: IterationState; name: string }>(
      `SELECT k.card_id, i.state, i.name FROM agile_iteration_card k JOIN agile_iteration i ON i.id = k.iteration_id WHERE k.card_id = ANY($2::text[]) AND k.iteration_id <> $1 AND (k.held OR (i.state = 'closed' AND NOT k.carried))`, [id, cardIds]))
      .map((r) => ({ cardId: r.card_id, state: r.state, name: r.name }));
  }

  async setCards(it: Iteration, cardIds: string[], at: string, actor: string, reason: string): Promise<IterationChange[]> {
    const db = await this.db.open();
    return db.transaction(async (tx) => {
      const now = new Set(it.cardIds);
      const want = new Set(cardIds);
      const added = cardIds.filter((c) => !now.has(c));
      const removed = it.cardIds.filter((c) => !want.has(c));
      for (const c of added) await tx.run('INSERT INTO agile_iteration_card (iteration_id, card_id, committed, held, added_at) VALUES ($1, $2, FALSE, TRUE, $3) ON CONFLICT (iteration_id, card_id) DO UPDATE SET held = TRUE, carried = FALSE, added_at = $3', [it.id, c, at]);
      for (const c of removed) await tx.run('DELETE FROM agile_iteration_card WHERE iteration_id = $1 AND card_id = $2', [it.id, c]);
      const changes: IterationChange[] = [
        ...added.map((cardId) => ({ at, kind: 'added' as const, cardId, reason })),
        ...removed.map((cardId) => ({ at, kind: 'removed' as const, cardId, reason })),
      ];
      if (it.state === 'active') for (const c of changes) await tx.run('INSERT INTO agile_iteration_change (id, iteration_id, at, actor, kind, card_id, reason) VALUES ($1, $2, $3, $4, $5, $6, $7)', [randomUUID(), it.id, c.at, actor, c.kind, c.cardId, c.reason]);
      return changes;
    });
  }

  async changes(id: string): Promise<IterationChange[]> {
    return (await (await this.db.open()).query<{ at: string; kind: IterationChange['kind']; card_id: string; reason: string }>('SELECT at, kind, card_id, reason FROM agile_iteration_change WHERE iteration_id = $1 ORDER BY at, id', [id]))
      .map((r) => ({ at: r.at, kind: r.kind, cardId: r.card_id, reason: r.reason }));
  }

  // Draft to live in one step: the unique index makes a second active iteration fail, whatever calls race.
  async commit(it: Iteration, at: string): Promise<boolean> {
    const db = await this.db.open();
    return db.transaction(async (tx) => {
      const done = await tx.run("UPDATE agile_iteration SET state = 'active', committed_at = $2, version = version + 1 WHERE id = $1 AND state = 'planned'", [it.id, at]);
      if (done.changes !== 1) return false;
      await tx.run('UPDATE agile_iteration_card SET committed = TRUE WHERE iteration_id = $1 AND held', [it.id]);
      return true;
    });
  }

  async endDue(now: string, projectId?: string): Promise<{ id: string; projectId: string }[]> {
    const db = await this.db.open();
    const params: unknown[] = [now];
    if (projectId) params.push(projectId);
    const where = `state = 'active' AND ends_at <= $1${projectId ? ' AND project_id = $2' : ''}`;
    if ((await db.query(`SELECT 1 FROM agile_iteration WHERE ${where} LIMIT 1`, params)).length === 0) return [];
    return (await db.query<{ id: string; project_id: string }>(
      `UPDATE agile_iteration SET state = 'ended', ended_at = $1, version = version + 1 WHERE state = 'active' AND ends_at <= $1${projectId ? ' AND project_id = $2' : ''} RETURNING id, project_id`, params))
      .map((r) => ({ id: r.id, projectId: r.project_id }));
  }

  // Closing frees every card the iteration held; each decided card is marked, carried ones also join the target.
  async close(it: Iteration, at: string, carried: string[], to: string | null, decided: string[]): Promise<void> {
    const db = await this.db.open();
    await db.transaction(async (tx) => {
      await tx.run("UPDATE agile_iteration SET state = 'closed', closed_at = $2, version = version + 1 WHERE id = $1", [it.id, at]);
      await tx.run('UPDATE agile_iteration_card SET held = FALSE WHERE iteration_id = $1', [it.id]);
      if (decided.length) await tx.run('UPDATE agile_iteration_card SET carried = TRUE WHERE iteration_id = $1 AND card_id = ANY($2::text[])', [it.id, decided]);
      if (to) for (const c of carried) await tx.run('INSERT INTO agile_iteration_card (iteration_id, card_id, committed, held, added_at) VALUES ($1, $2, FALSE, TRUE, $3) ON CONFLICT (iteration_id, card_id) DO UPDATE SET held = TRUE, carried = FALSE', [to, c, at]);
    });
  }
}
