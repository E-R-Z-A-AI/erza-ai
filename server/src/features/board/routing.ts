import type { RoutingDecision, WorkRequest } from '../../../../contracts/api.ts';
import type { BoardCard, BoardCardRow } from '../../../../contracts/board.ts';

export type RouteWork = (req: WorkRequest) => Promise<RoutingDecision>;

// What routing reads of a card: its words, the files it names, whether a check gates it, and who it is assigned to.
export function cardRequest(projectId: string, card: BoardCard | BoardCardRow, writes: string[], legacy: WorkRequest['legacy'], board: { profileId?: string }): WorkRequest {
  const gated = Boolean('doneWhen' in card && card.doneWhen) || ('criteria' in card && card.criteria.some((c) => c.command));
  const a = card.assignee;
  return {
    source: 'card', projectId, attended: true, trusted: true,
    text: [card.title, 'description' in card ? card.description : ''].filter(Boolean).join('\n'),
    writes, files: new Set([...writes, ...card.links.files]).size || undefined, doneGate: gated, budgetUsd: card.budgetUsd, legacy,
    ...(a?.kind === 'persona' ? { personaId: a.personaId } : {}),
    ...(a?.kind === 'agent' ? { pinned: { by: 'definition' as const, profileId: a.profileId } } : board.profileId ? { pinned: { by: 'person' as const, profileId: board.profileId } } : {}),
    item: { kind: 'card', id: card.id },
  };
}
