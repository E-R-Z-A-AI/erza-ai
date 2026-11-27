import { randomUUID } from 'node:crypto';
import type { BoardActor, BoardCard, KitSkip, KitTaskView, NewCard } from '../../../../contracts/board.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';
import type { CardStore } from './cards.ts';
import type { BoardDb } from './db.ts';
import type { KitSource } from './kit.ts';
import { fetchCard } from './read.ts';

export interface KitImported { cards: BoardCard[]; parent: BoardCard | null; skipped: KitSkip[] }

export const scopeOf = (ref: string) => ref.split('/')[0];

// The scope folder is named like S-001-price-rounding; the words after the id make the title.
export function scopeTitle(scope: string, contract: string): string {
  const folder = contract.split('/').find((s) => s.startsWith(`${scope}-`)) ?? '';
  const words = folder.slice(scope.length + 1).replace(/-/g, ' ').trim();
  return words ? `${scope}: ${words[0].toUpperCase()}${words.slice(1)}` : scope;
}

// Cards for kit tasks, with the kit's `needs` turned into card dependencies in both directions.
export class KitImport {
  private readonly cards: CardStore;
  private readonly db: BoardDb;
  private readonly kit: KitSource;
  private readonly cfg: BoardConfig;
  constructor(cards: CardStore, db: BoardDb, kit: KitSource, cfg: BoardConfig) { this.cards = cards; this.db = db; this.kit = kit; this.cfg = cfg; }

  private asCard(t: KitTaskView, parentId: string | null): NewCard {
    return {
      title: t.title.trim().slice(0, this.cfg.boardTitleChars) || t.ref,
      criteria: t.accept.map((text) => ({ id: randomUUID(), text, state: 'open' as const, setBy: null })),
      ...(parentId ? { parentId } : {}),
      links: { files: [], branch: null, task: t.ref },
    };
  }

  private async wire(tx: Database, scope: Scope, projectId: string, made: BoardCard[]): Promise<KitSkip[]> {
    const held = new Map((await tx.query<{ ref: string; id: string; status: string }>("SELECT links->>'task' AS ref, id, status FROM board_card WHERE project_id = $1 AND links->>'task' IS NOT NULL", [projectId])).map((r) => [r.ref, r]));
    const views = new Map(this.kit.list(projectId).map((v) => [v.ref, v]));
    const gone = new Set((await tx.query<{ task: string }>('SELECT task FROM board_kit_removed WHERE project_id = $1', [projectId])).map((r) => r.task));
    const skipped: KitSkip[] = [];
    const link = async (waiter: string, blocker: string) => {
      const [w, b] = [held.get(waiter), held.get(blocker)];
      if (!w || w.status === 'done') return;
      if (!b) { if (gone.has(blocker)) skipped.push({ card: waiter, waitsFor: blocker }); return; }
      if ((await this.cards.linkBlockers(tx, scope, projectId, w.id, [b.id])).length) skipped.push({ card: waiter, waitsFor: blocker });
    };
    for (const card of made) {
      const ref = card.links.task!;
      for (const need of views.get(ref)?.needs ?? []) await link(ref, need);
      for (const other of views.values()) if (other.ref !== ref && other.needs.includes(ref)) await link(other.ref, ref);
    }
    return skipped;
  }

  async add(scope: Scope, projectId: string, tasks: KitTaskView[], parentTitle: string | null, by: BoardActor): Promise<KitImported> {
    await this.db.guard(projectId);
    const db = await this.db.open();
    return db.transaction(async (tx) => {
      const held = new Set((await tx.query<{ ref: string }>("SELECT links->>'task' AS ref FROM board_card WHERE project_id = $1 AND links->>'task' IS NOT NULL", [projectId])).map((r) => r.ref));
      tasks = tasks.filter((t) => !held.has(t.ref));
      if (!tasks.length) return { cards: [], parent: null, skipped: [] };
      const title = parentTitle?.slice(0, this.cfg.boardTitleChars) ?? null;
      const known = title ? (await tx.query<{ id: string }>("SELECT id FROM board_card WHERE project_id = $1 AND kind = 'epic' AND title = $2 ORDER BY number LIMIT 1", [projectId, title]))[0] : undefined;
      const parent = known ? (await fetchCard(tx, scope, projectId, known.id))! : title ? await this.cards.insertIn(tx, scope, projectId, { title, kind: 'epic', links: { files: [], branch: null, task: null } }, by) : null;
      const cards: BoardCard[] = [];
      for (const t of tasks) cards.push(await this.cards.insertIn(tx, scope, projectId, this.asCard(t, parent?.id ?? null), by));
      await tx.run('DELETE FROM board_kit_removed WHERE project_id = $1 AND task = ANY($2::text[])', [projectId, tasks.map((t) => t.ref)]);
      const skipped = await this.wire(tx, scope, projectId, cards);
      const fresh = await Promise.all(cards.map(async (c) => (await fetchCard(tx, scope, projectId, c.id))!));
      return { cards: fresh, parent, skipped };
    });
  }
}
