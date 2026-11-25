import type { BoardActor, BoardCard, NeedsFirstInput } from '../../../../contracts/board.ts';
import { recordActivity } from './activity.ts';
import type { BoardConfig } from '../../shared/config/board.ts';
import { HttpError } from '../../shared/http.ts';
import type { Scope } from '../access/index.ts';
import { checkBlockers } from './dependencies.ts';
import type { CardStore } from './cards.ts';
import { edgesOf, refs } from './cards.ts';
import type { BoardDb } from './db.ts';
import { fetchCard } from './read.ts';

// A card found to need something else first: the other card (existing or new) becomes its blocker; the card keeps its status and shows as waiting.
export async function needsFirst(cards: CardStore, db: BoardDb, cfg: BoardConfig, scope: Scope, projectId: string, id: string, input: NeedsFirstInput, by: BoardActor): Promise<{ card: BoardCard; blocker: BoardCard }> {
  await db.guard(projectId);
  return (await db.open()).transaction(async (tx) => {
    const card = await fetchCard(tx, scope, projectId, id);
    if (!card) throw new HttpError('No such card in this project.', 404);
    const blocker = input.cardId
      ? await fetchCard(tx, scope, projectId, input.cardId)
      : await cards.insertIn(tx, scope, projectId, { title: input.title!, ...(card.parentId ? { parentId: card.parentId } : {}) }, by);
    if (!blocker) throw new HttpError('That card is not on this board.', 404);
    const wanted = [...new Set([...card.blockedBy, blocker.id])];
    checkBlockers({ id, projectId, parentId: card.parentId }, await refs(tx, scope, wanted), wanted, await edgesOf(tx, projectId), cfg.boardBlockersMax);
    if (!card.blockedBy.includes(blocker.id)) await tx.run('INSERT INTO board_dependency (card_id, blocked_by) VALUES ($1, $2)', [id, blocker.id]);
    await recordActivity(tx, id, by, 'field', null, { field: 'blockedBy' });
    await tx.run('UPDATE board_card SET version = version + 1, updated_at = $2 WHERE id = $1', [id, new Date().toISOString()]);
    return { card: (await fetchCard(tx, scope, projectId, id))!, blocker };
  });
}
