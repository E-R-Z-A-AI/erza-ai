import { int } from './parse.ts';

export interface WorkflowExpressionConfig {
  workflowExpressionValueChars: number;
  workflowExpressionListItems: number;
  workflowExpressionRegexChars: number;
  workflowExpressionRegexStates: number;
  workflowExpressionJsonDepth: number;
  workflowErrorChars: number;
  workflowTransformChars: number;
  workflowTransformMs: number;
  workflowTransformKillMs: number;
  workflowTransformStack: number;
  workflowTransformSequence: number;
  workflowTransformInputBytes: number;
  workflowTransformOutputBytes: number;
  workflowTransformMemoryMb: number;
  workflowTransformProcesses: number;
  workflowTransformQueue: number;
  workflowTransformCache: number;
}

export function workflowExpressionConfig(env: NodeJS.ProcessEnv): WorkflowExpressionConfig {
  return {
    workflowExpressionValueChars: int(env, 'ACC_WORKFLOW_EXPRESSION_VALUE_CHARS', 100_000, 1),
    workflowExpressionListItems: int(env, 'ACC_WORKFLOW_EXPRESSION_LIST_ITEMS', 10_000, 1),
    workflowExpressionRegexChars: int(env, 'ACC_WORKFLOW_EXPRESSION_REGEX_CHARS', 200, 1),
    workflowExpressionRegexStates: int(env, 'ACC_WORKFLOW_EXPRESSION_REGEX_STATES', 500, 1),
    workflowExpressionJsonDepth: int(env, 'ACC_WORKFLOW_EXPRESSION_JSON_DEPTH', 32, 1),
    workflowErrorChars: int(env, 'ACC_WORKFLOW_ERROR_CHARS', 500, 1),
    workflowTransformChars: int(env, 'ACC_WORKFLOW_TRANSFORM_CHARS', 4_000, 1),
    workflowTransformMs: int(env, 'ACC_WORKFLOW_TRANSFORM_MS', 2_000, 10),
    workflowTransformKillMs: int(env, 'ACC_WORKFLOW_TRANSFORM_KILL_MS', 3_000, 20),
    workflowTransformStack: int(env, 'ACC_WORKFLOW_TRANSFORM_STACK', 200, 10),
    workflowTransformSequence: int(env, 'ACC_WORKFLOW_TRANSFORM_SEQUENCE', 10_000, 1),
    workflowTransformInputBytes: int(env, 'ACC_WORKFLOW_TRANSFORM_INPUT_BYTES', 2_000_000, 1),
    workflowTransformOutputBytes: int(env, 'ACC_WORKFLOW_TRANSFORM_OUTPUT_BYTES', 2_000_000, 1),
    workflowTransformMemoryMb: int(env, 'ACC_WORKFLOW_TRANSFORM_MEMORY_MB', 256, 16),
    workflowTransformProcesses: int(env, 'ACC_WORKFLOW_TRANSFORM_PROCESSES', 2, 1),
    workflowTransformQueue: int(env, 'ACC_WORKFLOW_TRANSFORM_QUEUE', 20, 0),
    workflowTransformCache: int(env, 'ACC_WORKFLOW_TRANSFORM_CACHE', 200, 1),
  };
}
