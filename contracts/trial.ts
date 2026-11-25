import type { SessionStatus } from './sessions.ts';

// The field trial: a temporary page that counts how each ERZA feature was used and what came of it.
export const TRIAL_PERIODS = ['7d', '30d', '90d'] as const;
export type TrialPeriod = (typeof TRIAL_PERIODS)[number];
export const TRIAL_MARKS = ['useful', 'partly', 'wasted'] as const;
export type TrialMark = (typeof TRIAL_MARKS)[number];
// count: what the figure stands on (the whole of a share, the sessions behind a median); enough: count reached the threshold.
// share: value is the part, count the whole. value null: nothing to measure.
export interface TrialFigure { value: number | null; count: number; enough: boolean }
// number: a typical count per session, as opposed to a plain count of events.
export type TrialUnit = 'count' | 'number' | 'share' | 'duration' | 'tokens' | 'usd';
// previous: the period before, given only when both periods have enough to compare.
export interface TrialMeasure { id: string; label: string; unit: TrialUnit; now: TrialFigure; previous: TrialFigure | null; note?: string }
export interface TrialGap { label: string; reason: string }
export interface TrialSection { id: string; title: string; question: string; measures: TrialMeasure[]; gaps: TrialGap[] }
export interface TrialSessionMark { mark: TrialMark; note: string | null; at: string }
// ERZA's own reading of a finished session, from recorded facts only; the person's mark always wins over it.
export const TRIAL_READINGS = ['useful', 'mixed', 'wasted'] as const;
export type TrialReading = (typeof TRIAL_READINGS)[number];
export const TRIAL_READING_FACTS = ['undone', 'redone', 'failed', 'interrupted', 'cancelled', 'limited', 'failing-command', 'unchecked', 'work-left', 'follow-up', 'denied', 'costly', 'finished'] as const;
export type TrialReadingFact = (typeof TRIAL_READING_FACTS)[number];
// facts: what was recorded, in words; decidedBy: the fact whose rule set the reading, null when none matched and it read as useful.
export interface TrialSessionReading { reading: TrialReading; decidedBy: TrialReadingFact | null; facts: { id: TrialReadingFact; text: string }[] }
export interface TrialMarkRow { sessionId: string; projectId: string; projectName: string; title: string; status: SessionStatus; endedAt: string; mark: TrialSessionMark | null; reading: TrialSessionReading | null }
// marked: sessions with both a mark and a reading; enough: marked reached minMarks; poor: agreed fell below the share the config calls poor.
export interface TrialAgreement { marked: number; agreed: number; minMarks: number; enough: boolean; poor: boolean; byReading: Record<TrialReading, { marked: number; agreed: number }> }
// checked: marked sessions with ERZA's reading beside the mark, those that disagree first.
export interface TrialReadings { agreement: TrialAgreement; checked: TrialMarkRow[] }
// reach: the oldest record each store still holds, so a period that starts earlier is known to be partly unrecorded.
export interface TrialResponse {
  generatedAt: string; period: TrialPeriod; projectId: string | null; from: string; to: string; minCount: number; noteChars: number;
  reach: { audit: string | null; sessions: string | null; restore: string | null };
  sections: TrialSection[];
  marks: { counts: Record<TrialMark, number>; finished: number; waiting: TrialMarkRow[]; notes: TrialMarkRow[] };
  readings: TrialReadings;
}
export interface TrialExport { generatedAt: string; period: TrialPeriod; from: string; to: string; minCount: number; scopes: { projectId: string | null; projectName: string; sections: TrialSection[] }[]; readings: TrialMarkRow[] }
export interface TrialMarkBody { mark: TrialMark | null; note?: string | null }
export interface TrialMarkResponse { mark: TrialSessionMark | null; noteChars: number }
