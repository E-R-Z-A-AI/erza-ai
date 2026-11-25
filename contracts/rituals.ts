import type { CardReviewFlag } from './board.ts';
import type { ImprovementTarget } from './improvement.ts';

export const RITUALS = ['digest', 'review', 'retro'] as const;
export type Ritual = (typeof RITUALS)[number];

export interface DigestLine { text: string; cardId?: string; sessionId?: string; tone: 'neutral' | 'warn' | 'bad' }
export interface DigestSection { title: 'Agents did' | 'Waits on you' | 'Blocked' | 'Spend' | 'Limits'; lines: DigestLine[] }
export interface Digest { projectId: string; since: string; at: string; sections: DigestSection[]; hash: string; empty: boolean; stale: boolean }

export interface IterationReview {
  iterationId: string; goal: string;
  committed: number; approved: number; carried: number; added: number; removed: number;
  usd: { spent: number; capacity: number | null; unknownRuns: number };
  reviews: { done: number; capacity: number; medianWaitMinutes: number | null; overrides: number };
  flagged: { cardId: string; flags: CardReviewFlag[] }[];
  estimate: { medianAccuracy: number | null; worst: { cardId: string; ratio: number }[] };
  hash: string;
}

export const RETRO_KINDS = ['rework', 'over-budget', 'estimate-miss', 'stale-review', 'flag', 'override', 'lesson'] as const;
export interface RetroItem { kind: (typeof RETRO_KINDS)[number]; text: string; evidence: { cardId?: string; sessionId?: string; note: string }[] }
export interface Retro { iterationId: string; items: RetroItem[]; hash: string }
export interface RetroProposal { keep: string[]; stop: string[]; tryNext: string[] }

export interface RitualSettings { digest: { enabled: boolean; hour: number; channels: boolean }; review: { enabled: boolean }; retro: { enabled: boolean } }
export type RitualSettingsPatch = { digest?: Partial<RitualSettings['digest']>; review?: Partial<RitualSettings['review']>; retro?: Partial<RitualSettings['retro']> };

export interface RetroResponse { retro: Retro; proposal: RetroProposal }
export interface RetroProposeInput { line: string; target: ImprovementTarget }
