import { choice, flag, fraction, int } from './parse.ts';

const MIN_USD = 0.01;

export const UNDECLARED_WRITES = ['alone', 'parallel'] as const;

export interface WorkflowProjectConfig {
  workflowProjectNodes: boolean;
  workflowProjectFilesMax: number;
  workflowProjectFileHashBytes: number;
  workflowSpecsFolder: string;
  workflowSpecsExclude: string[];
  workflowSdlcParallel: number;
  workflowSdlcNotesChars: number;
  workflowCardsPerStep: number;
  workflowCardsPerRun: number;
  workflowLoopRunUsd: number;
  workflowSessionSlotWaitMs: number;
  workflowItemsPage: number;
  workflowApprovalWaitMs: number;
  workflowApprovalWaitMaxMs: number;
  workflowUndeclaredWrites: (typeof UNDECLARED_WRITES)[number];
  workflowRunBranchSegment: string;
  workflowIntegrateLockMs: number;
  workflowUnattendedWait: boolean;
  workflowHostCheckTimeoutMs: number;
  workflowHostCheckInstallTimeoutMs: number;
  workflowHostCheckEvidenceChars: number;
  workflowFileBatchMs: number;
  workflowFileBatchMax: number;
  workflowMapRolling: boolean;
  workflowAnswerNudges: number;
  workflowContinueSteps: boolean;
}

export function workflowProjectConfig(env: NodeJS.ProcessEnv): WorkflowProjectConfig {
  const loopUsd = fraction(env, 'ACC_WORKFLOW_LOOP_RUN_USD', 50);
  if (!(loopUsd >= MIN_USD)) throw new Error(`ACC_WORKFLOW_LOOP_RUN_USD must be at least ${MIN_USD}, got '${loopUsd}'`);
  return {
    workflowProjectNodes: flag(env, 'ACC_WORKFLOW_PROJECT_NODES', true),
    workflowProjectFilesMax: int(env, 'ACC_WORKFLOW_PROJECT_FILES_MAX', 500),
    workflowProjectFileHashBytes: int(env, 'ACC_WORKFLOW_PROJECT_FILE_HASH_BYTES', 1_000_000),
    workflowSpecsFolder: env.ACC_WORKFLOW_SPECS_FOLDER || '.agents/specs',
    workflowSpecsExclude: (env.ACC_WORKFLOW_SPECS_EXCLUDE ?? 'README.md,INDEX.md,*-INDEX.md,TEMPLATE.md,*-TEMPLATE.md,_*.md').split(',').map((p) => p.trim()).filter(Boolean),
    workflowSdlcParallel: Math.min(int(env, 'ACC_WORKFLOW_SDLC_PARALLEL', 4), 16),
    workflowSdlcNotesChars: int(env, 'ACC_WORKFLOW_SDLC_NOTES_CHARS', 2_000),
    workflowCardsPerStep: int(env, 'ACC_WORKFLOW_CARDS_PER_STEP', 20),
    workflowCardsPerRun: int(env, 'ACC_WORKFLOW_CARDS_PER_RUN', 50),
    workflowLoopRunUsd: loopUsd,
    workflowSessionSlotWaitMs: int(env, 'ACC_WORKFLOW_SESSION_SLOT_WAIT_MS', 600_000, 0),
    workflowItemsPage: int(env, 'ACC_WORKFLOW_ITEMS_PAGE', 100),
    workflowApprovalWaitMs: int(env, 'ACC_WORKFLOW_APPROVAL_WAIT_MS', 14_400_000),
    workflowApprovalWaitMaxMs: int(env, 'ACC_WORKFLOW_APPROVAL_WAIT_MAX_MS', 86_400_000),
    workflowUndeclaredWrites: choice(env, 'ACC_WORKFLOW_UNDECLARED_WRITES', UNDECLARED_WRITES, 'alone'),
    workflowRunBranchSegment: env.ACC_WORKFLOW_RUN_BRANCH_SEGMENT || 'run',
    workflowIntegrateLockMs: int(env, 'ACC_WORKFLOW_INTEGRATE_LOCK_MS', 120_000),
    workflowUnattendedWait: flag(env, 'ACC_WORKFLOW_UNATTENDED_WAIT', true),
    workflowHostCheckTimeoutMs: int(env, 'ACC_WORKFLOW_HOST_CHECK_TIMEOUT_MS', 3_600_000),
    workflowHostCheckInstallTimeoutMs: int(env, 'ACC_WORKFLOW_HOST_CHECK_INSTALL_TIMEOUT_MS', 900_000),
    workflowHostCheckEvidenceChars: int(env, 'ACC_WORKFLOW_HOST_CHECK_EVIDENCE_CHARS', 4_000),
    workflowFileBatchMs: int(env, 'ACC_WORKFLOW_FILE_BATCH_MS', 5_000),
    workflowFileBatchMax: int(env, 'ACC_WORKFLOW_FILE_BATCH_MAX', 200),
    workflowMapRolling: flag(env, 'ACC_WORKFLOW_MAP_ROLLING', false),
    workflowAnswerNudges: int(env, 'ACC_WORKFLOW_ANSWER_NUDGES', 2, 0),
    workflowContinueSteps: flag(env, 'ACC_WORKFLOW_CONTINUE_STEPS', true),
  };
}
