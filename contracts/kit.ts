import type { HarnessLayout } from './projects.ts';

// The Agent Harness Kit this app installs from: read where it lives; version is its git describe, as projects record it.
// builtIn: dir is the copy bundled with ERZA, not an ACC_KIT_DIR override.
export interface KitSource { dir: string; builtIn: boolean; available: boolean; version: string | null; error: string | null }
// What the kit's installer would archive before a fresh install (install.ps1 -Replace -Plan); refusal is why it would not run.
// mentions: tracked files that name a path the replace would move; runs marks the ones a CI job or script executes.
export interface KitMention { file: string; line: number; path: string; runs: boolean }
export interface KitReplacePlan { found: string[]; archive: string; dirty: string[]; refusal: string | null; mentions: KitMention[]; mentionsTotal: number }
export interface KitCommit { hash: string; date: string; subject: string }
// behind: commits in the kit since the project's stamp; null when the stamp names no commit this kit knows.
export interface KitProject { id: string; name: string; stamp: string | null; installedOn: string | null; behind: number | null; since: KitCommit[] }
export interface KitChangesResponse { kit: KitSource; commits: KitCommit[]; changelog: { path: string; text: string } | null; projects: KitProject[] }
export type KitPlanAction = 'replace' | 'same' | 'add' | 'keep' | 'merge';
// One kit file inside a project; sha: the start of its SHA-256, to tell copies apart.
export interface KitFile { path: string; bytes: number; sha: string }
// The kit as a project's own files show it. history: the project's commits that touched those files.
// scopes: parts of the project the kit knows (.agents/harness/scopes.json), 0 until /harness-init fills them; null when unreadable.
// commitCheck: a git pre-commit hook that runs the kit's workflow.
export interface KitState { layout: HarnessLayout; stamp: string | null; installedOn: string | null; files: KitFile[]; truncated: boolean; scopes: number | null; commitCheck: boolean; history: KitCommit[] }
export interface KitPlanResponse { known: boolean; reason: string | null; layout: HarnessLayout; files: { path: string; action: KitPlanAction }[] }

// A project's own kit records, read-only; path is relative to the project.
export interface KitRecord { path: string; title: string; date: string | null; status: string | null }
export interface MemoryKitResponse { installed: boolean; decisions: KitRecord[]; lessons: KitRecord[] }
export interface KitDecisionInput { ruling: string; why: string; alternative?: string; reopen: string; name?: string; entryId?: string }

// The kit's own numbers for one project, as `workflow metrics report -Json` states them; null where the kit is older than 2.0.
export interface KitEventCounts {
  sessions: number; gateBlocks: number; blocksThenPassed: number; checks: number; checksPassed: number; checksFailed: number;
  acceptPassed: number; acceptFailed: number; driftFindings: number; proposalsCreated: number; proposalsAccepted: number; proposalsRejected: number;
  failOpen: number; commitRefusals: number;
}
export interface KitGitCounts { since: string; until: string; days: number; commits: number; docsOnly: number; fixLike: number; withCheck: number; notRun: number }
// Cost and tokens of one Claude Code or Codex session, from ccusage; never parsed from the session files by ERZA.
export interface SessionCost { id: string; agent: string; lastActivity: string; costUsd: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheCreationTokens: number; models: string[] }
// olderKit: the project's kit predates 2.0, so only cost is shown; problem is then null and kept for failures.
export interface KitNumbers {
  projectId: string; projectName: string; since: string | null; problem: string | null; olderKit: boolean;
  events: KitEventCounts | null; git: KitGitCounts | null; baseline: KitGitCounts | null; proposalsWaiting: number;
  cost: { sessions: SessionCost[]; totalUsd: number };
}
// costProblem: why ccusage gave nothing this time; the kit's numbers still show.
export interface KitNumbersResponse { projects: KitNumbers[]; costFrom: string; costProblem: string | null; costAt: string | null; unassignedSessions: number }
// A drift finding drafted as a change to one doc; nothing is written until a person approves it.
export interface KitDocDraft {
  id: string; projectId: string; doc: string; findings: string[]; proposalFile: string | null;
  createdAt: string; before: string; after: string; state: 'waiting' | 'applied' | 'rejected' | 'stale';
  decidedBy?: string; decidedAt?: string; problem?: string; rung?: LadderRung;
}
export const LADDER_RUNGS = ['local', 'cli', 'api'] as const;
export type LadderRung = (typeof LADDER_RUNGS)[number];
export const LADDER_KINDS = ['doc-draft'] as const;
export type LadderKind = (typeof LADDER_KINDS)[number];
// refusals and engineErrors count by short code. reservedUsd is what the daily cap set aside (for cli, the cost its sessions reported), not a billed figure; costPerAccepted stays null until a draft is accepted.
export interface LadderRungReport {
  kind: LadderKind; rung: LadderRung; attempts: number; accepted: number;
  refusals: Record<string, number>; engineErrors: Record<string, number>; skipped: Record<string, number>;
  reservedUsd: number; costPerAccepted: number | null;
}
export interface LadderReport {
  rungs: LadderRungReport[]; order: Record<LadderKind, LadderRung[]>;
  api: { host: string | null; model: string; ready: boolean; dailyUsd: number; spentUsd: number; approved: Partial<Record<LadderKind, { at: string; by: string; host: string }>> };
}
// A lesson or rule an agent proposed in .agents/proposals/inbox/, read from the file the kit wrote.
export interface KitProposal { projectId: string; file: string; first: string; text: string; session: string | null; created: string | null; drift: boolean }
export interface WeeklyReport { projectId: string; projectName: string; week: string; writtenAt: string; model: string; text: string }
export interface WeeklyReportsResponse { reports: WeeklyReport[] }
