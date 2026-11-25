import type { Velocity } from './estimate.ts';

export interface RoundDay { day: string; scope: number; finished: number; approved: number }
export interface RoundProgress { iterationId: string; from: string; to: string; today: string | null; days: RoundDay[] }

export interface PeriodSummary {
  id: string | null; label: string; from: string; to: string; running: boolean;
  planned: number | null; inRound: number; approved: number;
  usd: number; unknownRuns: number; limitUsd: number | null;
}
export interface QueueHistory { from: string; to: string; limit: number; points: { at: string; waiting: number }[] }
export interface EstimateRow { cardId: string; number: number; title: string; estimateUsd: number; actualUsd: number | null; unknownRuns: number; ratio: number | null; doneAt: string }
export interface TimeSplit { agentMinutes: number; reviewWaitMinutes: number; blockedMinutes: number; cards: number }

export interface WorkReports {
  by: 'round' | 'week';
  periods: PeriodSummary[];
  queue: QueueHistory;
  estimates: { rows: EstimateRow[]; medianRatio: number | null; noEstimate: number };
  time: TimeSplit;
  velocity: Velocity;
}
