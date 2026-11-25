import { CARD_PRIORITIES, type BoardCardRow } from '../../../../../contracts/board.ts';
import type { NewProposal } from '../../../../../contracts/board-proposals.ts';

const rank = (r: BoardCardRow) => CARD_PRIORITIES.indexOf(r.priority);

// Ready: open, a card not an epic, no open blocker, nothing running on it.
export function readyCards(rows: BoardCardRow[], active: (sessionId: string) => boolean): BoardCardRow[] {
  return rows
    .filter((r) => r.kind === 'card' && (r.status === 'todo' || r.status === 'backlog') && !r.blocked && !r.sessionIds.some(active))
    .sort((a, b) => rank(b) - rank(a) || a.position - b.position || a.number - b.number);
}

export function suggestNext(rows: BoardCardRow[], active: (sessionId: string) => boolean): NewProposal<'suggest-next'> | null {
  const top = readyCards(rows, active)[0];
  if (!top) return null;
  return {
    projectId: top.projectId, cardId: top.id, kind: 'suggest-next',
    payload: { why: `It is ready: nothing it waits for is open${top.priority === 'none' ? '' : `, and its priority is ${top.priority}`}.` },
    reason: `Card ${top.number} looks like the best next card.`, evidence: [{ note: `priority ${top.priority}, position in To do` }],
    dedupeKey: `suggest-next:${top.id}:${top.version}`, basis: { cardVersion: top.version },
  };
}
