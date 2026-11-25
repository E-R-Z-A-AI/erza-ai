import type { CardStatus } from '../../../../contracts/board.ts';
import { HttpError } from '../../shared/http.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';
import type { Scope } from '../access/index.ts';

// To do holds backlog and todo, so one order runs across both.
export const columnOf = (status: CardStatus): CardStatus[] => (status === 'backlog' || status === 'todo' ? ['backlog', 'todo'] : [status]);

export interface Spacing { step: number; minGap: number }

// A position between two neighbours; when the gap is gone the column is renumbered and the place is found again.
export async function positionFor(db: Database, scope: Scope, projectId: string, status: CardStatus, beforeId: string | undefined, leaving: string | null, gap: Spacing): Promise<number> {
  const rows = () => db.query<{ id: string; position: number }>('SELECT id, position FROM board_card WHERE project_id = $1 AND scope_kind = $2 AND scope_id = $3 AND status = ANY($4::text[]) AND id <> $5 ORDER BY position, number', [projectId, scope.kind, scope.id, columnOf(status), leaving ?? '']);
  let column = await rows();
  if (!beforeId) return (column.at(-1)?.position ?? 0) + gap.step;
  for (let renumbered = false; ; renumbered = true) {
    const at = column.findIndex((r) => r.id === beforeId);
    if (at === -1) throw new HttpError('beforeId must be a card of the column the card moves into.');
    const next = column[at].position;
    const prev = at > 0 ? column[at - 1].position : next - gap.step;
    if (next - prev >= gap.minGap) return (prev + next) / 2;
    if (renumbered) throw new HttpError('The column could not be reordered.', 409);
    for (const [i, r] of column.entries()) await db.run('UPDATE board_card SET position = $2 WHERE id = $1', [r.id, (i + 1) * gap.step]);
    column = await rows();
  }
}
