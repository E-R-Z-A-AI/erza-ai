import type { CarryProposal, CarryReason, Iteration } from '../../../../../contracts/iterations.ts';
import type { WorkRecord } from '../../board/index.ts';

export const reasonOf = (r: WorkRecord): CarryReason | null => {
  const { status, blocked } = r.card;
  if (status === 'done') return null;
  return status === 'in_review' ? 'in-review' : status === 'in_progress' ? 'in-progress' : status === 'blocked' || blocked ? 'blocked' : 'not-started';
};

// What would move on: unfinished cards, cards waiting for review first. A card in review cannot go back to the backlog, so it is listed as staying.
export function proposeCarry(it: Iteration, records: readonly WorkRecord[], next: Iteration | null): CarryProposal {
  const reasons = Object.fromEntries(records.filter((r) => it.cardIds.includes(r.card.id)).flatMap((r) => { const why = reasonOf(r); return why ? [[r.card.id, why] as const] : []; })) as Record<string, CarryReason>;
  const ids = Object.keys(reasons).sort((a, b) => Number(reasons[b] === 'in-review') - Number(reasons[a] === 'in-review'));
  const to = next ? { kind: 'iteration' as const, id: next.id } : { kind: 'backlog' as const };
  const staying = next ? [] : ids.filter((id) => reasons[id] === 'in-review');
  return { carryOver: { cardIds: ids.filter((id) => !staying.includes(id)), to, reason: reasons, release: staying }, staying };
}
