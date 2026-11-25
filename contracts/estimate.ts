import type { BoardCard } from './board.ts';

export const ESTIMATE_SOURCES = ['person', 'history', 'model'] as const;
export type EstimateSource = (typeof ESTIMATE_SOURCES)[number];
export type EstimateConfidence = 'low' | 'medium' | 'high';

export interface CardEstimate { cardId: string; usd: number; minutes: number | null; reviewRounds: number; by: EstimateSource; basis: string; confidence: EstimateConfidence; at: string }
export type EstimateProposal = Omit<CardEstimate, 'cardId' | 'at'>;

export interface CardActual {
  cardId: string;
  usd: number; unknownRuns: number;
  agentMinutes: number; reviewWaitMinutes: number; blockedMinutes: number;
  rounds: number;
  cycleMinutes: number | null;
  estimate: CardEstimate | null;
  accuracy: { usdRatio: number | null };
}

export interface CardCost { cardId: string; estimateUsd: number | null; reviewRounds: number | null; actualUsd: number; unknownRuns: number }
export interface CardCostsResponse { cards: CardCost[] }

export interface Velocity {
  from: string; to: string;
  cardsApproved: number; usdApproved: number; unknownRuns: number;
  reviewsDone: number;
  medianCycleMinutes: number | null; medianReviewWaitMinutes: number | null;
  medianAccuracy: number | null;
}

export interface EstimatorPort { propose(card: BoardCard, history: CardActual[]): Promise<EstimateProposal | null> }

export interface EstimateResponse { estimate: CardEstimate | null; actual: CardActual }
export interface ProposeResponse { proposal: EstimateProposal | null; reason: string | null }
export interface EstimateInput { usd: number; minutes?: number | null; reviewRounds?: number; from?: string; fromBy?: 'history' | 'model' }
