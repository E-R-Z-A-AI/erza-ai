import { int, list } from './parse.ts';

export interface ScopeApprovalConfig {
  scopePathsMax: number;
  scopeReasonChars: number;
  scopeDeniedPaths: string[];
  scopeDecisionsFile: string;
  scopeBranchScan: number;
  scopeKitTimeoutMs: number;
}

export function scopeApprovalConfig(env: NodeJS.ProcessEnv): ScopeApprovalConfig {
  return {
    scopePathsMax: int(env, 'ACC_TASK_SCOPE_PATHS_MAX', 20),
    scopeReasonChars: int(env, 'ACC_TASK_SCOPE_REASON_CHARS', 1_500),
    scopeDeniedPaths: list(env.ACC_TASK_SCOPE_DENIED ?? '.agents/harness,.agents/decisions,.claude,.codex,.git'),
    scopeDecisionsFile: env.ACC_TASK_SCOPE_DECISIONS_FILE?.trim() || '.agents/decisions/scope-approvals.md',
    scopeBranchScan: int(env, 'ACC_TASK_SCOPE_BRANCH_SCAN', 30),
    scopeKitTimeoutMs: int(env, 'ACC_TASK_SCOPE_KIT_TIMEOUT_MS', 120_000),
  };
}
