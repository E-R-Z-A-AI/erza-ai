import type { BoardCard } from '../../../../../contracts/board.ts';
import type { NewProposal, ProposalPayloads } from '../../../../../contracts/board-proposals.ts';
import { MINUTE_MS } from '../../../shared/time.ts';

export interface RunState { sessionId: string; lastEventAt: string; ended: boolean; failure: string | null }

// The loop guard's own words when it stops a session; matched here so a stop it made reads as looping.
const LOOP_MARK = 'kept repeating';

export function stuckTrigger(run: RunState, now: number, stuckMinutes: number): ProposalPayloads['block']['trigger'] | null {
  if (run.ended) return run.failure?.includes(LOOP_MARK) ? 'looping' : null;
  return now - new Date(run.lastEventAt).getTime() >= stuckMinutes * MINUTE_MS ? 'no-progress' : null;
}

// One proposal per card and session; the card stays where it is until the person applies it.
export function blockProposal(card: BoardCard, run: RunState, now: number, stuckMinutes: number): NewProposal<'block'> | null {
  const trigger = stuckTrigger(run, now, stuckMinutes);
  if (!trigger) return null;
  const reason = trigger === 'looping' ? 'The session was stopped because it kept repeating the same step.' : `The session has shown nothing new for ${stuckMinutes} minutes or more.`;
  return {
    projectId: card.projectId, cardId: card.id, kind: 'block', payload: { reason, trigger },
    reason: `Card ${card.number} looks stuck. ${reason}`, evidence: [{ sessionId: run.sessionId, note: trigger }],
    dedupeKey: `block:${card.id}:${run.sessionId}`, basis: { cardVersion: card.version },
  };
}
