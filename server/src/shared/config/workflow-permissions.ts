import { flag, int } from './parse.ts';

export interface WorkflowPermissionsConfig {
  workflowManifestMaxEntries: number;
  workflowManifestDepth: number;
  workflowGuardTimeoutMs: number;
  workflowManifestBackfill: boolean;
}

export const MANIFEST_LIMIT_DEFAULTS = { maxEntries: 500, depth: 3 } as const;

export function workflowPermissionsConfig(env: NodeJS.ProcessEnv): WorkflowPermissionsConfig {
  return {
    workflowManifestMaxEntries: int(env, 'ACC_WORKFLOW_MANIFEST_MAX_ENTRIES', MANIFEST_LIMIT_DEFAULTS.maxEntries),
    workflowManifestDepth: int(env, 'ACC_WORKFLOW_MANIFEST_DEPTH', MANIFEST_LIMIT_DEFAULTS.depth),
    workflowGuardTimeoutMs: int(env, 'ACC_WORKFLOW_GUARD_TIMEOUT_MS', 5_000, 100),
    workflowManifestBackfill: flag(env, 'ACC_WORKFLOW_MANIFEST_BACKFILL', true),
  };
}
