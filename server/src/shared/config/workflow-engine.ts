import { choice, fraction, int } from './parse.ts';

// One engine since 2026-11-17; the setting stays as the door back (implementation-plan.md D3b).
export const WORKFLOW_ENGINES = ['own'] as const;
// Taken out; a setting still naming one starts the own runner instead of stopping ERZA.
const GONE_ENGINES = ['lang' + 'graph'];
let warned = false;

function engineSetting(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const named = env.ACC_WORKFLOW_ENGINE ?? '';
  if (!GONE_ENGINES.includes(named)) return env;
  if (!warned) { warned = true; console.warn(`ACC_WORKFLOW_ENGINE=${named} names an engine that was removed; ERZA runs its own. Remove the setting.`); }
  return { ...env, ACC_WORKFLOW_ENGINE: undefined };
}

export interface WorkflowEngineConfig {
  workflowEngine: (typeof WORKFLOW_ENGINES)[number];
  workflowLeaseMs: number;
  workflowSweepMs: number;
  workflowStepLimit: number;
  workflowInboxPage: number;
  workflowTraceStepsPage: number;
  workflowStateSteps: number;
  workflowRunRetentionDays: number;
  workflowRetentionBatch: number;
  workflowRetentionEveryMs: number;
  workflowMaxDrivers: number;
  workflowStateMaxBytes: number;
  workflowStepTimeoutMs: number;
  workflowExpressionSteps: number;
  workflowSessionPollMs: number;
  workflowModelMaxTokens: number;
  workflowAgentMaxTurns: number;
  workflowAgentTurnUsd: number;
  workflowAgentLastTurnPrompt: string;
  workflowAgentRepairPrompt: string;
  workflowAgentReadChars: number;
  workflowEventPage: number;
  workflowTokenFlushMs: number;
  workflowTokenFlushChars: number;
  workflowApprovalItemChars: number;
  workflowForeachMax: number;
  workflowSearchLimit: number;
  workflowSubworkflowDepth: number;
  workflowTestMaxCases: number;
  workflowTestTimeoutMs: number;
}

export function workflowEngineConfig(env: NodeJS.ProcessEnv): WorkflowEngineConfig {
  return {
    workflowEngine: choice(engineSetting(env), 'ACC_WORKFLOW_ENGINE', WORKFLOW_ENGINES, 'own'),
    workflowLeaseMs: int(env, 'ACC_WORKFLOW_LEASE_MS', 30_000, 100),
    workflowSweepMs: int(env, 'ACC_WORKFLOW_SWEEP_MS', 15_000, 100),
    workflowStepLimit: int(env, 'ACC_WORKFLOW_STEP_LIMIT', 1_000),
    workflowInboxPage: int(env, 'ACC_WORKFLOW_INBOX_PAGE', 200, 1),
    workflowTraceStepsPage: int(env, 'ACC_WORKFLOW_TRACE_STEPS_PAGE', 200, 1),
    workflowStateSteps: int(env, 'ACC_WORKFLOW_STATE_STEPS', 200, 1),
    workflowRunRetentionDays: int(env, 'ACC_WORKFLOW_RUN_RETENTION_DAYS', 0, 0),
    workflowRetentionBatch: int(env, 'ACC_WORKFLOW_RETENTION_BATCH', 500, 1),
    workflowRetentionEveryMs: int(env, 'ACC_WORKFLOW_RETENTION_EVERY_MS', 3_600_000, 0),
    workflowMaxDrivers: int(env, 'ACC_WORKFLOW_MAX_DRIVERS', 100, 1),
    workflowStateMaxBytes: int(env, 'ACC_WORKFLOW_STATE_MAX_BYTES', 20_000_000, 1_000),
    workflowStepTimeoutMs: int(env, 'ACC_WORKFLOW_STEP_TIMEOUT_MS', 1_800_000),
    workflowExpressionSteps: int(env, 'ACC_WORKFLOW_EXPRESSION_STEPS', 10_000),
    workflowSessionPollMs: int(env, 'ACC_WORKFLOW_SESSION_POLL_MS', 1_000, 10),
    workflowModelMaxTokens: int(env, 'ACC_WORKFLOW_MODEL_MAX_TOKENS', 4_096),
    workflowAgentMaxTurns: int(env, 'ACC_WORKFLOW_AGENT_MAX_TURNS', 10),
    workflowAgentTurnUsd: fraction(env, 'ACC_WORKFLOW_AGENT_TURN_USD', 0.05),
    workflowAgentLastTurnPrompt: env.ACC_WORKFLOW_AGENT_LAST_TURN_PROMPT || 'This is your last turn and no tools are left. Write your final answer now from what you have found so far; do not say what you would do next.',
    workflowAgentRepairPrompt: env.ACC_WORKFLOW_AGENT_REPAIR_PROMPT || 'Your answer does not match the required format: {reason} Answer again with only the corrected JSON.',
    workflowAgentReadChars: int(env, 'ACC_WORKFLOW_AGENT_READ_CHARS', 20_000, 100),
    workflowApprovalItemChars: int(env, 'ACC_WORKFLOW_APPROVAL_ITEM_CHARS', 300),
    workflowEventPage: int(env, 'ACC_WORKFLOW_EVENT_PAGE', 500),
    workflowTokenFlushMs: int(env, 'ACC_WORKFLOW_TOKEN_FLUSH_MS', 250, 10),
    workflowTokenFlushChars: int(env, 'ACC_WORKFLOW_TOKEN_FLUSH_CHARS', 400),
    workflowForeachMax: int(env, 'ACC_WORKFLOW_FOREACH_MAX', 100),
    workflowSearchLimit: int(env, 'ACC_WORKFLOW_SEARCH_LIMIT', 8),
    workflowSubworkflowDepth: int(env, 'ACC_WORKFLOW_SUBWORKFLOW_DEPTH', 3),
    workflowTestMaxCases: int(env, 'ACC_WORKFLOW_TEST_MAX_CASES', 50),
    workflowTestTimeoutMs: int(env, 'ACC_WORKFLOW_TEST_TIMEOUT_MS', 30_000, 100),
  };
}
