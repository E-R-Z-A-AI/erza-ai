import { WAITING_REASON } from '../../../../contracts/board.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';

// Blocked cards that were waiting (not stopped by a session) and have no open blocker left.
export async function readyAfter(tx: Database, scope: Scope, doneId: string): Promise<string[]> {
  const rows = await tx.query<{ id: string }>(
    `SELECT c.id FROM board_card c WHERE c.status = 'blocked' AND c.blocked_reason LIKE $4 AND c.scope_kind = $2 AND c.scope_id = $3
       AND EXISTS (SELECT 1 FROM board_dependency d WHERE d.card_id = c.id AND d.blocked_by = $1)
       AND NOT EXISTS (SELECT 1 FROM board_dependency d JOIN board_card b ON b.id = d.blocked_by WHERE d.card_id = c.id AND b.status <> 'done')`,
    [doneId, scope.kind, scope.id, `${WAITING_REASON}%`]);
  return rows.map((r) => r.id);
}
