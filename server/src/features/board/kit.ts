import { KIT_TASK_DONE, type BoardCard, type KitLink, type KitProposalKind, type KitTaskView } from '../../../../contracts/board.ts';
import type { Database } from '../../shared/infrastructure/database/index.ts';

export interface KitSource { find: (projectId: string, ref: string) => KitTaskView | null; list: (projectId: string) => KitTaskView[] }

// A proposal is only ever shown; the person decides, and Done goes through the person-only route.
export function proposalOf(status: BoardCard['status'], task: KitTaskView | null): KitProposalKind | null {
  if (!task || status === 'done') return null;
  if (task.state === KIT_TASK_DONE) return 'done';
  if (task.state === 'review' && status !== 'in_review') return 'review';
  if (task.state === 'blocked' && status !== 'blocked') return 'blocked';
  return null;
}

export function kitLinkOf(kit: KitSource, card: BoardCard): KitLink | null {
  const ref = card.links.task;
  if (!ref) return null;
  const task = kit.find(card.projectId, ref);
  return { ref, task, proposal: proposalOf(card.status, task) };
}

export async function linkedRefs(db: Database, projectId: string): Promise<Set<string>> {
  const rows = await db.query<{ ref: string }>("SELECT links->>'task' AS ref FROM board_card WHERE project_id = $1 AND links->>'task' IS NOT NULL", [projectId]);
  return new Set(rows.map((r) => r.ref));
}

export async function removedRefs(db: Database, projectId: string): Promise<Set<string>> {
  return new Set((await db.query<{ task: string }>('SELECT task FROM board_kit_removed WHERE project_id = $1', [projectId])).map((r) => r.task));
}
