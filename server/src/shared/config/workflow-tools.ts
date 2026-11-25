import { int } from './parse.ts';

export interface WorkflowToolsConfig {
  workflowHttpTimeoutMs: number;
  workflowHttpMaxTimeoutMs: number;
  workflowHttpResponseChars: number;
  workflowToolOutputChars: number;
  workflowApprovalPreviewChars: number;
  workflowWebhookWindowMs: number;
  workflowWebhookBodyBytes: number;
}

export function workflowToolsConfig(env: NodeJS.ProcessEnv): WorkflowToolsConfig {
  return {
    workflowHttpTimeoutMs: int(env, 'ACC_WORKFLOW_HTTP_TIMEOUT_MS', 30_000, 100),
    workflowHttpMaxTimeoutMs: int(env, 'ACC_WORKFLOW_HTTP_MAX_TIMEOUT_MS', 120_000, 100),
    workflowHttpResponseChars: int(env, 'ACC_WORKFLOW_HTTP_RESPONSE_CHARS', 200_000, 100),
    workflowToolOutputChars: int(env, 'ACC_WORKFLOW_TOOL_OUTPUT_CHARS', 200_000, 100),
    workflowApprovalPreviewChars: int(env, 'ACC_WORKFLOW_APPROVAL_PREVIEW_CHARS', 600, 50),
    workflowWebhookWindowMs: int(env, 'ACC_WORKFLOW_WEBHOOK_WINDOW_MS', 300_000, 1_000),
    workflowWebhookBodyBytes: int(env, 'ACC_WORKFLOW_WEBHOOK_BODY_BYTES', 1_000_000, 1_000),
  };
}
