import type { GitState, HarnessInfo, Project } from './projects.ts';

export type Status = 'verified' | 'failed' | 'warning' | 'stale' | 'missing' | 'not-configured' | 'not-tested' | 'unknown' | 'configured' | 'observed';
export type OperationStatus = 'running' | 'passed' | 'failed' | 'error' | 'timeout' | 'cancelled' | 'not-installed';
export type OperationName = 'report' | 'doctor' | 'tasks-check' | 'handoff-validate' | 'check-index' | 'impact' | 'build-index' | 'sync-spec-index' | 'verify-execute' | 'verify-full' | 'install-kit' | 'update-kit' | 'replace-kit';
export type EvidenceState = 'none' | 'failed' | 'fresh' | 'stale' | 'unknown';
export type ApprovalState = 'pending' | 'allowed' | 'denied' | 'expired';

// A task that claims to be finished owes fresh evidence; the kit enforces it, the screens only point at it.
export const claimsDone = (state: string): boolean => state === 'review' || state === 'done';
// The kit's tasks check: once done, later merged work may move the same files, so only missing or failed proof counts.
export const owesProof = (t: { state: string; evidence: { status: EvidenceState } }): boolean =>
  claimsDone(t.state) && t.evidence.status !== 'fresh' && !(t.state === 'done' && (t.evidence.status === 'stale' || t.evidence.status === 'unknown'));

export interface Evidence { status: EvidenceState; when: string | null; recorded: string | null; current: string | null }
// The agent holding a task's lease in the kit (workflow.ps1 tasks claim); stale: the lease ran out and anyone may take it over.
export interface TaskClaim { agent: string; model: string | null; session: string | null; parent: string | null; claimed: string | null; expires: string | null; stale: boolean }
export interface ReportTask { id: string; title: string; state: string; owner: string; evidence: Evidence; tokens: number | null; budget: number | null; claim: TaskClaim | null }
export interface Handoff { id: string; status: string; owner: string; next: string; updated: string; stale: boolean }
export interface VerificationRun {
  started: string;
  head: string | null;
  passed: boolean;
  evidence: 'fresh' | 'stale' | 'unknown';
  results: { operation: string; command: string; passed: boolean; seconds: number | null }[];
  skipped: { command: string; why: string }[];
}
export interface HarnessReport {
  repository: string;
  generated: string;
  branch: string | null;
  head: string | null;
  kit: string | null;
  doctor: { passed: boolean; errors: string[]; warnings: string[]; checked: Record<string, number> };
  tasks: ReportTask[];
  handoff: Handoff[];
  verification: VerificationRun | null;
  knowledge: { files: number; lines: number | null; unreachable: string[]; largest: { path: string; lines: number }[]; maxLines: number | null };
  hooks: { script: string; event: string; claude: boolean; codex: boolean }[];
}

// fix: how to install a program that was not found, when ERZA knows it.
export interface ToolInfo { found: boolean; path: string | null; version: string | null; error?: string; fix?: string | null }
export interface ToolStatus extends ToolInfo { id: string; label: string }

export interface Operation {
  id: string;
  projectId: string;
  op: OperationName;
  label: string;
  status: OperationStatus;
  message: string;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  json: unknown;
}

// ref: the task or stream id the item names, so the screen can open it.
export interface Attention { severity: 'error' | 'warning' | 'info'; area: string; text: string; ref?: string }
export interface TaskSummary { total: number; byState: Record<string, number>; blocked: number; needsEvidence: number }
export interface OverviewResponse {
  project: Project;
  git: GitState;
  harness: HarnessInfo;
  report: HarnessReport | null;
  reportAt: string | null;
  reportError: string | null;
  statuses: { doctor: Status; verification: Status; claudeHooks: Status; codexHooks: Status };
  hooksObserved: { at: string; sessionId: string } | null;
  tasks: TaskSummary | null;
  attention: Attention[];
  operations: Operation[];
  activeSessions: number;
}

export interface Section { heading: string; text: string }
export interface TaskDetail { key: string; folder: string; fields: Record<string, string>; writes: string[]; needs: string[]; provides: string[]; readsFirst: string[]; sections: Section[]; accept: string[]; reportSections: Section[]; reason: string | null; instructions: string }
export interface TaskRow extends ReportTask { detail: TaskDetail | null }
export interface TaskEdit { title?: string; goal?: string; outOfScope?: string; accept?: string[]; writes?: string[] }
export interface TaskEditResult { ref: string; check: { status: string; message: string } | null }
export interface TasksResponse { tasks: TaskRow[]; reportAt: string | null }
