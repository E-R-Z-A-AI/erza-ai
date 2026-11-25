export type PullState = 'open' | 'draft' | 'merged' | 'closed';

export interface PullChecks { passed: number; failed: number; pending: number }
export interface PullView { number: number; title: string; state: PullState; url: string; checks: PullChecks }

export type PullResponse =
  | { status: 'found'; branch: string; pull: PullView }
  | { status: 'none'; branch: string }
  | { status: 'unavailable'; branch: string; note: string };

export interface ChangedFile { path: string; added: number | null; removed: number | null; binary: boolean; diff: string | null; truncated: boolean }

export interface BranchChanges {
  branch: string | null;
  base: string | null;
  branches: string[];
  files: ChangedFile[];
  hidden: boolean;
  truncated: boolean;
  note: string | null;
}
