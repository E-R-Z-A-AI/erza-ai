import { flag, int, list } from './parse.ts';

export interface WorkflowActionsConfig {
  workflowModelFallbackMax: number;
  workflowModelFallbackStatus: string;
  workflowAttemptReasonChars: number;
  actionListMax: number;
  workflowRequestSchemes: string[];
  workflowRequestBodyChars: number;
  workflowRequestPatternChars: number;
  actionExposeEnabled: boolean;
  actionCallTimeoutMs: number;
  actionCallsPerMinute: number;
  actionArgChars: number;
}

const STATUS_LIST = /^\s*\d{3}(\s*-\s*\d{3})?(\s*,\s*\d{3}(\s*-\s*\d{3})?)*\s*$/;

export function workflowActionsConfig(env: NodeJS.ProcessEnv): WorkflowActionsConfig {
  const status = env.ACC_WORKFLOW_MODEL_FALLBACK_STATUS?.trim() || '408,429,500-599';
  if (!STATUS_LIST.test(status)) throw new Error(`ACC_WORKFLOW_MODEL_FALLBACK_STATUS must be HTTP statuses and ranges like 408,429,500-599, got '${status}'`);
  return {
    workflowModelFallbackMax: int(env, 'ACC_WORKFLOW_MODEL_FALLBACK_MAX', 5),
    workflowModelFallbackStatus: status,
    workflowAttemptReasonChars: int(env, 'ACC_WORKFLOW_ATTEMPT_REASON_CHARS', 200),
    actionListMax: int(env, 'ACC_ACTION_LIST_MAX', 500),
    workflowRequestSchemes: list(env.ACC_WORKFLOW_REQUEST_SCHEMES ?? 'https').map((x) => x.toLowerCase()),
    workflowRequestBodyChars: int(env, 'ACC_WORKFLOW_REQUEST_BODY_CHARS', 100_000),
    workflowRequestPatternChars: int(env, 'ACC_WORKFLOW_REQUEST_PATTERN_CHARS', 500),
    actionExposeEnabled: flag(env, 'ACC_ACTION_EXPOSE_ENABLED', false),
    actionCallTimeoutMs: int(env, 'ACC_ACTION_CALL_TIMEOUT_MS', 60_000),
    actionCallsPerMinute: int(env, 'ACC_ACTION_CALLS_PER_MINUTE', 30),
    actionArgChars: int(env, 'ACC_ACTION_ARG_CHARS', 20_000),
  };
}
