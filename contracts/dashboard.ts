import type { AuditChain, RiskTier } from './evidence.ts';
import type { ScheduleOutcome } from './schedules.ts';
import type { SessionStatus } from './sessions.ts';

export const DASHBOARD_LAYERS = ['identity', 'context', 'skills', 'memory', 'connections', 'verification', 'automations'] as const;
export type DashboardLayerId = (typeof DASHBOARD_LAYERS)[number];
// ready: nothing to do; attention: set up but something needs a look; empty: not set up yet.
export type DashboardLayerState = 'ready' | 'attention' | 'empty';
export interface DashboardFix { label: string; view: string; projectId: string | null }
export interface DashboardLayer {
  id: DashboardLayerId; state: DashboardLayerState; summary: string;
  facts: { label: string; value: string }[];
  missing: string | null; fix: DashboardFix | null;
}
export interface DashboardKnowledge { projectId: string; projectName: string; files: number; passages: number; indexedAt: string | null; semantic: { service: string; coveragePct: number } | null; media: { ocr: number; transcribed: number; skipped: number } }
export interface DashboardResponse {
  generatedAt: string;
  layers: DashboardLayer[];
  chain: AuditChain;
  // Projects a daily brief can be started in.
  briefProjects: { id: string; name: string }[];
  briefDays: number;
}

// How the work went over a range, counted from what ERZA recorded. Only counts, durations, tokens and cost; the one
// text is a command asked for approval, as the Activity log already holds it.
export const DASHBOARD_RANGES = ['today', '7d', '30d', '90d'] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];
export type DashboardUnit = 'hour' | 'day' | 'week';
export const SESSION_ENDINGS = ['completed', 'failed', 'limited', 'cancelled', 'interrupted'] as const;
export type SessionEnding = (typeof SESSION_ENDINGS)[number];
// Who settled an approval: the person, the project's tier policy, one of its command rules, refused because nobody was
// there (unattended), never allowed (floor), or nobody answered in time.
export const APPROVAL_DECIDERS = ['person', 'policy', 'rule', 'unattended', 'floor', 'timeout'] as const;
export type ApprovalDecider = (typeof APPROVAL_DECIDERS)[number];
// Aligned with DashboardActivity.buckets. cost null: nothing in that bucket reported a cost.
export interface DashboardUsageSeries { provider: string; model: string | null; cost: (number | null)[]; fresh: number[]; cached: number[]; output: number[]; costReported: boolean; tokensReported: boolean }
export interface DashboardSpread { count: number; median: number | null; p90: number | null }
export interface DashboardCommand { command: string; projectId: string; asked: number; allowed: number }
// off: why it does not run on its own; null while it is on.
export interface DashboardSchedule { id: string; title: string; projectId: string; projectName: string; off: string | null; nextDue: string | null; running: boolean; runs: { at: string; outcome: ScheduleOutcome; sessionId: string | null }[] }
// One row of "who carries the work": a project, or a runtime with its model. Figures cover the range.
// tokens: new input and output; cached: input re-read from the cache, kept apart so it does not swell the figure.
export interface DashboardCarrier { id: string; label: string; provider: string | null; model: string | null; sessions: number; workMs: number; costUsd: number | null; tokens: number | null; cached: number | null }
// from: when the records behind a section start; a bucket before it has no record, which is not zero.
export interface DashboardActivity {
  generatedAt: string; range: DashboardRange; unit: DashboardUnit; projectId: string | null;
  // Bucket i covers [buckets[i], buckets[i + 1] ?? end), in the bridge's local time.
  buckets: string[]; end: string;
  now: { running: number; waiting: number; waitingSince: string | null; projects: string[] };
  usage: { from: string | null; series: DashboardUsageSeries[]; costMissing: string[]; tokensMissing: string[] };
  sessions: {
    from: string | null; ended: Record<SessionEnding, number[]>; work: DashboardSpread;
    // finished: sessions that ended in range; checked: those in software projects, where "changed and not checked" applies.
    evidence: { finished: number; warned: number; failedCommand: number; checked: number; unchecked: number };
  };
  approvals: { from: string | null; decided: Record<ApprovalDecider, number[]>; tiers: Record<RiskTier, number>; dangerous: number; wait: DashboardSpread; commands: DashboardCommand[] };
  schedules: DashboardSchedule[];
  projects: DashboardCarrier[];
  agents: DashboardCarrier[];
  knowledge: DashboardKnowledge[];
  memory: { total: number; before: number; added: number[]; waiting: number };
  // wentWrong: of those sessions, the ones that failed, stopped at a limit, or whose last command failed.
  skills: { enabled: number; opened: { name: string; sessions: number; wentWrong: number }[] };
}
export const DRILL_KINDS = ['ended', 'usage'] as const;
export type DrillKind = (typeof DRILL_KINDS)[number];
export interface DashboardDrillRow { id: string; title: string; projectId: string; projectName: string; provider: string; model: string | null; status: SessionStatus; endedAt: string | null; workMs: number; costUsd: number | null; tokens: number | null; cached: number | null; warning: 'failed-command' | 'unchecked' | null }
export interface DashboardDrillResponse { rows: DashboardDrillRow[]; total: number }
