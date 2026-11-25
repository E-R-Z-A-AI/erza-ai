import { workStatus, type ProjectItem } from '../../../../contracts/board.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';
import { columnOf } from './position.ts';
import { splitText } from './text.ts';

export interface LegacyBoards {
  // adopted: the file was already stripped of its items by an earlier import.
  projects(): { id: string; items: ProjectItem[]; itemCounter: number | undefined; adopted: boolean }[];
  // A copy of the project file, verified, kept once before the first card is moved; throws when it cannot be trusted.
  backup(): void;
  // The file stops holding the project's items; the board is their only home from here.
  adopt(projectId: string): void;
  // What the raw file says it holds, before any parsing dropped an item; the import must insert exactly this many.
  expected?(projectId: string): number;
}

// Numbers of the file are kept; an item without one takes the next after the highest, oldest first, so none is ever reused.
export function numberItems(items: readonly ProjectItem[], itemCounter: number | undefined): { numbers: Map<string, number>; counter: number } {
  const numbers = new Map<string, number>();
  const used = new Set<number>();
  let top = itemCounter ?? 0;
  for (const i of items) if (i.number && !used.has(i.number)) { numbers.set(i.id, i.number); used.add(i.number); top = Math.max(top, i.number); }
  for (const i of [...items].filter((x) => !numbers.has(x.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))) numbers.set(i.id, ++top);
  return { numbers, counter: top };
}

async function importOne(tx: Database, scope: Scope, project: ReturnType<LegacyBoards['projects']>[number], cfg: BoardConfig): Promise<number> {
  const { numbers, counter } = numberItems(project.items, project.itemCounter);
  if (counter > 0) await tx.run('INSERT INTO board_counter (project_id, last_number, scope_kind, scope_id) VALUES ($1, $2, $3, $4) ON CONFLICT (project_id) DO UPDATE SET last_number = GREATEST(board_counter.last_number, $2)', [project.id, counter, scope.kind, scope.id]);
  const places = new Map<string, number>();
  const sessions = project.items.flatMap((i) => i.sessionIds ?? []);
  if (new Set(sessions).size !== sessions.length) throw new Error('A session is linked to more than one item.');
  let inserted = 0;
  let linked = 0;
  for (const item of project.items) {
    const status = workStatus(item);
    const column = columnOf(status)[0];
    const position = (places.get(column) ?? 0) + cfg.boardPositionStep;
    places.set(column, position);
    const { title, description } = splitText(item.text, cfg);
    inserted += (await tx.run(`INSERT INTO board_card (id, project_id, number, title, description, status, position, done_by, created_at, updated_at, scope_kind, scope_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11)`, [item.id, project.id, numbers.get(item.id)!, title, description, status, position, status === 'done' ? 'person' : null, item.createdAt, scope.kind, scope.id])).changes;
    for (const [seq, sessionId] of (item.sessionIds ?? []).entries()) {
      linked += (await tx.run('INSERT INTO board_run (session_id, card_id, started_at, seq) VALUES ($1, $2, $3, $4)', [sessionId, item.id, item.createdAt, seq + 1])).changes;
    }
  }
  if (linked !== sessions.length) throw new Error('The session links moved do not match the file.');
  return inserted;
}

const LOST = 'The board store was recovered empty, but this project had already moved its cards there. They are in the quarantined store (see the Inbox notice) and in the copy of the project list kept before the move (the file that ends in .pre-board).';

// Per project, once. Returns the projects that did not verify, with why: their file is untouched and the board refuses writes for them.
export async function importLegacy(db: Database, legacy: LegacyBoards, cfg: BoardConfig, scope: Scope, imported: (projectId: string, cards: number) => void): Promise<Map<string, string>> {
  const done = new Set((await db.query<{ project_id: string }>('SELECT project_id FROM board_import')).map((r) => r.project_id));
  const todo = legacy.projects().filter((p) => !done.has(p.id));
  const refused = new Map<string, string>();
  const lost = todo.filter((p) => p.adopted);
  for (const p of lost) refused.set(p.id, LOST);
  const moving = todo.filter((p) => !p.adopted);
  let backedUp = true;
  if (moving.some((p) => p.items.length || (legacy.expected?.(p.id) ?? 0))) {
    try { legacy.backup(); } catch (error) {
      backedUp = false;
      console.warn(`The project file could not be backed up, so no board was moved: ${(error as Error).message}`);
    }
  }
  for (const project of moving) {
    if (!backedUp && (project.items.length || (legacy.expected?.(project.id) ?? 0))) { refused.set(project.id, 'The project file could not be backed up safely, so its cards stay where they are.'); continue; }
    try {
      await db.transaction(async (tx) => {
        const inserted = await importOne(tx, scope, project, cfg);
        if (inserted !== (legacy.expected?.(project.id) ?? project.items.length)) throw new Error('The cards moved do not match the cards in the file.');
        await tx.run('INSERT INTO board_import (project_id, imported_at, cards) VALUES ($1, $2, $3)', [project.id, new Date().toISOString(), inserted]);
      });
    } catch (error) {
      console.warn(`The board of project ${project.id} was not moved: ${(error as Error).message}`);
      refused.set(project.id, `This board could not be moved to its new store (${(error as Error).message}). Your cards are untouched in the old file.`);
      continue;
    }
    if (project.items.length) legacy.adopt(project.id);
    imported(project.id, project.items.length);
  }
  return refused;
}
