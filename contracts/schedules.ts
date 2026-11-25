import type { CardStatus } from './board.ts';
// Wall-clock time in the schedule's time zone. days: 0 is Sunday; absent means every day. monthly day: 1 to 31; a month
// without that day runs on its last day.
// minutes: whole minutes, from the minimum interval up to 59. cron: five fields, read in the schedule's time zone.
export type ScheduleCadence = { kind: 'daily'; at: string; days?: number[] } | { kind: 'interval'; hours: number } | { kind: 'monthly'; at: string; day: number } | { kind: 'minutes'; every: number } | { kind: 'cron'; expr: string };
// What the app itself announces; a schedule may run on one of them in place of a cadence.
export const APP_EVENT_NAMES = ['git-head-moved', 'index-synced', 'inbox-changed', 'session-settled', 'board-card-changed'] as const;
export type AppEventName = (typeof APP_EVENT_NAMES)[number];
// Runs once after the last matching event of its own project and a quiet time of debounceMs (the configured one when absent).
// status: for board-card-changed, only a card the person created in or moved into that column.
export interface ScheduleEventTrigger { name: AppEventName; debounceMs?: number; status?: CardStatus }
export const SCHEDULE_OUTCOMES = ['passed', 'failed', 'cancelled', 'missed', 'skipped-busy', 'skipped-off', 'limited', 'nothing-new'] as const;
export type ScheduleOutcome = (typeof SCHEDULE_OUTCOMES)[number];
export interface Schedule {
  id: string; projectId: string; title: string; prompt: string; providerId: string; mode: string; cadence: ScheduleCadence;
  enabled: boolean; createdAt: string; consecutiveFailures: number; disabledReason?: string;
  // connections: the project's enabled MCP connections this schedule may use; none unless chosen.
  // trust: the manual run that passed with the current prompt, runtime, mode and connections; required to turn it on.
  connections: string[]; trust: { at: string; sessionId: string } | null;
  // Its own "stop after" in place of the configured one, up to the configured maximum.
  ceiling?: ScheduleCeiling;
  // An IANA name such as Europe/Berlin; daily times are read in it.
  timeZone: string;
  // An ERZA job in place of an agent session; absent runs the prompt as a session. A job has no runtime, mode or connections.
  job?: ScheduleJob;
  // The published workflow a job of kind workflow starts, in the personal scope.
  workflowId?: string;
  // Runs on this event in place of the cadence, which is then kept but unused; absent runs on the cadence.
  event?: ScheduleEventTrigger;
  // Tell the person only when a run's result changed or it failed; an unchanged run is logged as nothing new.
  onlyChanges?: boolean;
  // auto-model: routing picks the model and effort of each run among the trusted runtime's profiles; absent or fixed runs as passed.
  executor?: 'fixed' | 'auto-model';
}
// kit-drift: the kit's drift check, its findings drafted as doc changes for approval. weekly-report: the project's week in facts, for the person only.
// agile-digest, agile-review, agile-retro: the board's rituals, built from facts without a model and posted to the Inbox only when they changed.
export const SCHEDULE_JOBS = ['kit-drift', 'weekly-report', 'workflow', 'agile-digest', 'agile-review', 'agile-retro'] as const;
export type ScheduleJob = (typeof SCHEDULE_JOBS)[number];
export interface ScheduleCeiling { minutes?: number; turns?: number }
// Where a run stops by itself: wall-clock minutes, steps (model turns), and dollars where the runtime reports cost; null is no limit.
export interface RunCeiling { minutes: number | null; turns: number | null; budgetUsd: number | null }
// summary: the start of the session's final text (the draft), or why the run did not happen.
// retry: this run was try `attempt` of `of` after a transient failure; retryAt: this run failed that way and is tried again then. event: the app event that started this run.
// costUsd: what the run's session reported it cost; absent when it reported none.
export interface ScheduleRun { scheduleId: string; sessionId: string | null; startedAt: string; endedAt: string; outcome: ScheduleOutcome; summary: string; costUsd?: number; retry?: { attempt: number; of: number; reason: string }; retryAt?: string; event?: string }
// nextDue: null while turned off; a time in the past means it is due and waiting for a free slot; a pending retry comes first. runs: newest first.
export interface ScheduleView extends Schedule { nextDue: string | null; running: { sessionId: string | null; startedAt: string } | null; runs: ScheduleRun[] }
// providers: the modes a run may use without anyone there to approve, and the one offered first.
// machineTimeZone: the computer's own zone, which new schedules take.
export interface SchedulesResponse {
  schedules: ScheduleView[];
  machineTimeZone: string;
  // writing: the modes in which a run changes files, through the executor, in a separate copy left for review.
  providers: { id: string; modes: string[]; defaultMode: string | null; writing: string[] }[];
  limits: { titleChars: number; promptChars: number; maxIntervalHours: number; minIntervalMinutes: number; catchUpMs: number; approvalTimeoutMs: number; failureLimit: number; concurrency: number;
    ceiling: RunCeiling & { maxMinutes: number; maxTurns: number }; retryMinutes: number[]; eventDebounceMs: number; eventDebounceMaxMs: number };
}
// problem: why a save would refuse this cron expression; next: its next runs when there is none.
export interface CronPreview { problem: string | null; next: string[] }
