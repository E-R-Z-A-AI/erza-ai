export const ITERATION_STATES = ['planned', 'active', 'ended', 'closed'] as const;
export type IterationState = (typeof ITERATION_STATES)[number];

export interface Iteration {
  id: string; projectId: string; name: string; goal: string;
  startsAt: string; endsAt: string; state: IterationState;
  capacity: { reviews: number; usd: number | null };
  committedAt: string | null;
  cardIds: string[];
  committedCardIds: string[];
  createdAt: string; closedAt: string | null; version: number;
}

export type IterationVerdict = 'within' | 'over-reviews' | 'over-usd' | 'over-both';

export interface IterationChange { at: string; kind: 'added' | 'removed'; cardId: string; reason: string }

export interface IterationPlan {
  iteration: Iteration;
  load: { cards: number; estimatedReviews: number; estimatedUsd: number | null; unestimated: number };
  verdict: IterationVerdict;
  suggested: { reviews: number; usd: number | null; basis: string };
  changes: IterationChange[];
}

export type CarryReason = 'in-review' | 'blocked' | 'not-started' | 'in-progress';
export interface CarryOver { cardIds: string[]; to: { kind: 'iteration'; id: string } | { kind: 'backlog' }; reason: Record<string, CarryReason>; release?: string[] }
export interface CarryProposal { carryOver: CarryOver; staying: string[] }

export interface IterationInput { name: string; goal: string; startsAt?: string; endsAt?: string }
export interface IterationPatch { version: number; name?: string; goal?: string; startsAt?: string; endsAt?: string; capacity?: { reviews?: number; usd?: number | null }; cardIds?: string[] }

export interface IterationsResponse { iterations: Iteration[] }
export interface AgileSettings { iterations: boolean; reviewLimit: number }
export interface ProjectAgile { iterations?: boolean; reviewLimit?: number }
