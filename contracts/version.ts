import type { AppRelease } from './desktop.ts';

// What the bridge runs against what is in its folder now. A commit is null outside a git checkout.
export interface PageBuild { commit: string | null; builtAt: string }
export interface RunningVersion { git: boolean; commit: string | null; subject: string | null; dirty: boolean; startedAt: string; build: PageBuild | null }
export type VersionChangeKind = 'commits' | 'moved' | 'uncommitted' | 'page' | 'dependencies' | 'release';
export interface VersionChange { kind: VersionChangeKind; text: string }
export interface VersionCommit { hash: string; subject: string }
// dependencies: 'unknown' when node_modules holds no record of what it was installed from.
export interface VersionStatus {
  state: 'same' | 'newer';
  summary: string;
  running: RunningVersion;
  disk: { commit: string | null; dirty: boolean };
  commits: { count: number; shown: VersionCommit[] };
  changes: VersionChange[];
  dependencies: 'same' | 'changed' | 'unknown';
  checkedAt: string;
  note: string | null;
  lastRestart: RestartOutcome | null;
  // Set in the installed app: its version, signature and what the update feed offers.
  release?: AppRelease | null;
  // True when the installed app started this server; older servers leave it out.
  desktopApp?: boolean;
}
export type UpdateKind = 'update' | 'restart';
export type UpdateStepState = 'waiting' | 'running' | 'done' | 'failed';
export interface UpdateStep { id: 'backup' | 'build' | 'download' | 'check' | 'restart'; label: string; state: UpdateStepState; detail: string | null }
// POST /api/lifecycle/update and /restart take { force } like stop; the progress is polled at GET /api/lifecycle/update.
export interface UpdateProgress {
  kind: UpdateKind;
  startedAt: string;
  steps: UpdateStep[];
  outcome: 'running' | 'restarting' | 'failed' | 'nothing';
  error: string | null;
  logFile: string;
  outputFile: string;
  restartTimeoutMs: number;
}
// Written by the restart helper to the update log; the next bridge reads the last one back.
export interface RestartOutcome { at: string; kind: UpdateKind; ok: boolean; commit: string | null; detail: string }
