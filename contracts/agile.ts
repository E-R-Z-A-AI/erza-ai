import type { BoardCard, BoardCardRow, BoardReview, CardKind, CardStatus, Criterion, NewCard } from './board.ts';

export const EPIC_STATES = ['empty', 'open', 'blocked', 'ready-to-close'] as const;
export type EpicState = (typeof EPIC_STATES)[number];

export interface EpicRollup {
  epicId: string; number: number; title: string; status: CardStatus;
  cards: { total: number; byStatus: Record<CardStatus, number> };
  criteria: { met: number; total: number };
  review: { waiting: number; oldestWaitingMs: number | null };
  spend: { usd: number; unknownRuns: number; estimateUsd: number | null };
  state: EpicState;
  specTitle: string | null;
}

export interface EpicsResponse { epics: EpicRollup[] }
export interface EpicResponse { epic: BoardCard; rollup: EpicRollup; children: BoardCardRow[] }
export interface EpicProposal { epic: Pick<NewCard, 'title' | 'kind' | 'links'>; cards: { title: string; criteria: string[] }[] }

export type GateState = 'ready' | 'needs-attention' | 'blocked';
export interface GateReason { source: 'criteria' | 'evidence' | 'checker' | 'guard' | 'branch'; code: string; text: string; overridable: boolean }
export type GateChecker = { result: 'met' | 'unmet' | 'unchecked'; reason: string; costUsd: number | null };
export const NO_MACHINE_CHECK = 'no machine check';
export interface DoneGate { cardId: string; sessionId: string | null; state: GateState; notice: typeof NO_MACHINE_CHECK | null; reasons: GateReason[]; checker: GateChecker | null; builtAt: string }
export interface GateResponse { gate: DoneGate }

export interface DoneGateInput {
  criteria: Criterion[]; waivers: { criterionId: string; reason: string }[];
  review: BoardReview | null;
  checker: GateChecker | null;
  config: { requireChecker: boolean };
  card: { kind: CardKind; nonCode: boolean; hasDoneWhen: boolean };
  guardStops: string[];
}

export interface CardChecker { check(a: { cardId: string; sessionIds: string[]; doneWhen: string; signal: AbortSignal }): Promise<GateChecker> }

export interface ReviewQueue {
  projectId: string;
  items: { cardId: string; kind: 'in-review' | 'awaiting-approval'; since: string; ageMs: number; stale: boolean }[];
  count: number;
  limit: number;
  inFlightUsd: number | null;
  inFlightLimitUsd: number | null;
  oldestMs: number | null;
}

export const CAPACITY_CODES = ['review-full', 'spend-full'] as const;
export type CapacityCode = (typeof CAPACITY_CODES)[number];
export type CapacityDecision = { ok: true } | { ok: false; code: CapacityCode; count: number; limit: number; reason: string };

// planned: starts already chosen in the same batch; each will land in review and spend its budget.
export interface CapacityPort { check(projectId: string, extraUsd: number | null, planned?: { count: number; usd: number }): Promise<CapacityDecision> }
