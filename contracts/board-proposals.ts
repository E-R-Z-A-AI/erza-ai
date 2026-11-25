import type { CardAssignee } from './board.ts';

export const PROPOSAL_KINDS = ['write-card', 'breakdown', 'block', 'suggest-next', 'suggest-agent'] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

// dependsOn: indexes of earlier cards in the same list; a later card never comes first.
export interface ProposedCard { title: string; description: string; criteria: string[]; files: string[]; dependsOn: number[] }
export interface ProposalPayloads {
  // questions: ERZA asks first when the card does not say what done means; there is nothing to apply until a draft.
  'write-card': { stage: 'questions'; questions: string[] } | { stage: 'draft'; description: string; criteria: string[] };
  breakdown: { goal: string; cards: ProposedCard[]; dropped: string[] };
  block: { reason: string; trigger: 'too-long' | 'looping' | 'no-progress' };
  // Applying it puts the card at the top of To do; starting it stays the person's click.
  'suggest-next': { why: string };
  'suggest-agent': { assignee: CardAssignee; why: string; basedOn: { reviews: number; approved: number } };
}
export const PROPOSAL_STATES = ['open', 'applied', 'dismissed', 'expired', 'stale'] as const;
export type ProposalState = (typeof PROPOSAL_STATES)[number];

export interface BoardProposal<K extends ProposalKind = ProposalKind> {
  id: string; projectId: string; cardId: string | null; kind: K; payload: ProposalPayloads[K];
  reason: string; evidence: { sessionId?: string; note: string }[];
  state: ProposalState; createdAt: string; decidedAt: string | null;
  // One open proposal per key; a dismissed key is not offered again.
  dedupeKey: string;
  // Apply refuses when the card has changed since.
  basis: { cardVersion: number | null };
}
export type NewProposal<K extends ProposalKind = ProposalKind> = Omit<BoardProposal<K>, 'id' | 'state' | 'createdAt' | 'decidedAt'>;
export interface ProposalsResponse { proposals: BoardProposal[] }
export interface ProposalResponse { proposal: BoardProposal }
