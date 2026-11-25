import { int } from './parse.ts';

export interface InboundHookConfig {
  workflowWebhookRatePerMin: number;
  workflowWebhookRateBurst: number;
  workflowWebhookRateKeys: number;
  workflowWebhookPathMultiple: number;
  workflowWebhookBodyTimeoutMs: number;
}

export function inboundHookConfig(env: NodeJS.ProcessEnv): InboundHookConfig {
  return {
    workflowWebhookRatePerMin: int(env, 'ACC_WORKFLOW_WEBHOOK_RATE_PER_MIN', 60),
    workflowWebhookRateBurst: int(env, 'ACC_WORKFLOW_WEBHOOK_RATE_BURST', 20),
    workflowWebhookPathMultiple: int(env, 'ACC_WORKFLOW_WEBHOOK_PATH_MULTIPLE', 10, 1),
    workflowWebhookRateKeys: int(env, 'ACC_WORKFLOW_WEBHOOK_RATE_KEYS', 5000, 10),
    workflowWebhookBodyTimeoutMs: int(env, 'ACC_WORKFLOW_WEBHOOK_BODY_TIMEOUT_MS', 10_000, 100),
  };
}
