export type QuestionKind = 'status' | 'recall' | 'cross-project' | 'reasoning';
// projectId: where the source lives, so it can be opened (a session's conversation, a project's overview).
export interface PersonalAnswerSource { kind: 'store' | 'graph' | 'knowledge' | 'session'; ref: string; label: string; projectId?: string }

// modelFree: no model wrote it. warning: set only when the question needed a model and none answered.
// next: the question needs a conversation, not a quick answer.
export interface PersonalAnswer {
  text: string;
  sources: PersonalAnswerSource[];
  route: QuestionKind;
  routedBy: 'rule' | 'model' | 'fallback';
  latencyMs: number;
  modelFree: boolean;
  warning: string | null;
  next: 'conversation' | null;
  // The record the person can mark; absent when it could not be kept.
  recordId?: string;
}
export const ANSWER_MARKS = ['useful', 'partly', 'wasted'] as const;
export type AnswerMark = typeof ANSWER_MARKS[number];
export interface AnswerRecord { id: string; route: string; latencyMs: number; tokens: number | null; sources: string[]; mark: AnswerMark | null; askedAgainWithinMs: number | null }
export interface AnswerRouteSummary { route: string; answers: number; medianLatencyMs: number; marked: Record<AnswerMark, number>; askedAgain: number }
export interface AnswerSummary { answers: number; unmarked: number; askedAgain: number; askedAgainWindowMs: number; routes: AnswerRouteSummary[] }
export interface PersonalAnswerRequest { text: string }

export interface PersonalStatusItem { title: string; project: string | null; projectId?: string; status?: string; sessionId?: string; at?: string; unanswered?: boolean }
export interface PersonalStatus { waiting: PersonalStatusItem[]; running: PersonalStatusItem[]; finished: PersonalStatusItem[]; waitingTotal: number }
