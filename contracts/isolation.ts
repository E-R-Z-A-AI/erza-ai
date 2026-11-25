// A session that ran in its own git worktree. state: active while the copy exists; the others say how it ended.
export type IsolationState = 'active' | 'merged' | 'kept' | 'discarded';
export interface IsolatedWorktree {
  sessionId: string; projectId: string; repo: string; path: string; branch: string; base: string; baseBranch: string | null;
  gitdir?: string;
  // The workflow item run whose steps share this copy.
  runId?: string;
  createdAt: string; uncommittedAtStart: number; state: IsolationState; endedAt: string | null; note: string | null;
}
// diff: null for a binary file or one past the size limit.
export interface IsolationFile { path: string; added: number | null; removed: number | null; untracked: boolean; diff: string | null; truncated: boolean }
// target: the main checkout a merge would go into; problem says why it cannot take one now.
export interface IsolationReview { files: IsolationFile[]; uncommitted: number; truncated: boolean; target: { branch: string | null; problem: string | null } }
export interface IsolationResponse { worktree: IsolatedWorktree | null; review: IsolationReview | null }
export interface IsolationActionResponse { worktree: IsolatedWorktree; message: string }
export interface OrphanWorktree { path: string; repo: string; branch: string | null; reason: string; sessionId: string | null }
export interface OrphansResponse { orphans: OrphanWorktree[] }

// A copy of a project folder kept in ERZA's own store. turns: every turn it stands before, the first one took it.
export interface RestorePoint {
  id: string; at: string; kind: 'turn' | 'before-restore';
  turns: { sessionId: string; title: string; turn: number }[];
  // Files that differ between it and the folder now; null when the folder could not be read this time.
  changedSince: number | null;
}
export interface RestoreSkip { at: string; sessionId: string | null; turn: number | null; reason: string }
export interface RestorePointsResponse { points: RestorePoint[]; skipped: RestoreSkip | null }
// by: the session that wrote it after the point; null when it is the person's own change or ERZA cannot tell.
export interface RestoreChange {
  path: string; kind: 'added' | 'changed' | 'deleted'; added: number | null; removed: number | null;
  diff: string | null; truncated: boolean; by: { sessionId: string; title: string } | null; note: string;
}
// shown: a digest of the files listed, sent back with a going back so it acts on exactly those.
export interface RestoreChangesResponse { point: RestorePoint; changes: RestoreChange[]; truncated: boolean; shown: string }
// include 'agent' keeps the person's own changes; count is the number of files the person was told will change.
export interface RestoreRequest { path?: string; include: 'agent' | 'all'; confirm: boolean; count: number; shown: string }
export interface RestoreActionResponse { message: string; restored: number; kept: string[]; undo: string | null }
