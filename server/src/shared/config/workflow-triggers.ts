import { flag, int } from './parse.ts';

export interface WorkflowTriggersConfig {
  workflowTriggersV2: boolean;
  workflowForms: boolean;
  workflowCron: boolean;
  workflowWebhooks: boolean;
  workflowMinuteSchedules: boolean;
  workflowChangeTriggers: boolean;
  workflowWebhookFailLimit: number;
  workflowWebhookFailWindowMs: number;
  workflowWebhookLockoutMs: number;
  workflowWebhookQueryKeys: number;
  workflowWebhookDedupeMs: number;
  workflowWebhookReplyMaxMs: number;
  workflowWebhookReplyMaxWaiting: number;
  workflowWebhookReplyBodyBytes: number;
  workflowWebhookReplyPollMs: number;
  formCsrfTtlMs: number;
  formStepWaitMs: number;
  formMaxFields: number;
  formFieldChars: number;
  formTextareaChars: number;
  formKeyName: string;
  scheduleMinIntervalMinutes: number;
  scheduleCronSample: number;
  scheduleCronPreviewRuns: number;
}

export function workflowTriggersConfig(env: NodeJS.ProcessEnv): WorkflowTriggersConfig {
  return {
    workflowTriggersV2: flag(env, 'ACC_WORKFLOW_TRIGGERS_V2', true),
    workflowForms: flag(env, 'ACC_WORKFLOW_FORMS', true),
    workflowCron: flag(env, 'ACC_WORKFLOW_CRON', true),
    workflowWebhooks: flag(env, 'ACC_WORKFLOW_WEBHOOKS', true),
    workflowMinuteSchedules: flag(env, 'ACC_WORKFLOW_MINUTE_SCHEDULES', true),
    workflowChangeTriggers: flag(env, 'ACC_WORKFLOW_CHANGE_TRIGGERS', true),
    workflowWebhookFailLimit: int(env, 'ACC_WORKFLOW_WEBHOOK_FAIL_LIMIT', 10),
    workflowWebhookFailWindowMs: int(env, 'ACC_WORKFLOW_WEBHOOK_FAIL_WINDOW_MS', 60_000),
    workflowWebhookLockoutMs: int(env, 'ACC_WORKFLOW_WEBHOOK_LOCKOUT_MS', 300_000),
    workflowWebhookQueryKeys: int(env, 'ACC_WORKFLOW_WEBHOOK_QUERY_KEYS', 20),
    workflowWebhookDedupeMs: int(env, 'ACC_WORKFLOW_WEBHOOK_DEDUPE_MS', 600_000),
    workflowWebhookReplyMaxMs: int(env, 'ACC_WORKFLOW_WEBHOOK_REPLY_MAX_MS', 30_000, 100),
    workflowWebhookReplyMaxWaiting: int(env, 'ACC_WORKFLOW_WEBHOOK_REPLY_MAX_WAITING', 8),
    workflowWebhookReplyBodyBytes: int(env, 'ACC_WORKFLOW_WEBHOOK_REPLY_BODY_BYTES', 100_000),
    workflowWebhookReplyPollMs: int(env, 'ACC_WORKFLOW_WEBHOOK_REPLY_POLL_MS', 200, 10),
    formCsrfTtlMs: int(env, 'ACC_FORM_CSRF_TTL_MS', 3_600_000),
    formStepWaitMs: int(env, 'ACC_FORM_STEP_WAIT_MS', 15_000, 0),
    formMaxFields: int(env, 'ACC_FORM_MAX_FIELDS', 50),
    formFieldChars: int(env, 'ACC_FORM_FIELD_CHARS', 10_000),
    formTextareaChars: int(env, 'ACC_FORM_TEXTAREA_CHARS', 200),
    formKeyName: env.ACC_FORM_KEY_NAME?.trim() || 'ERZA_FORM_KEY',
    scheduleMinIntervalMinutes: int(env, 'ACC_SCHEDULE_MIN_INTERVAL_MINUTES', 5),
    scheduleCronSample: int(env, 'ACC_SCHEDULE_CRON_SAMPLE', 48, 2),
    scheduleCronPreviewRuns: int(env, 'ACC_SCHEDULE_CRON_PREVIEW_RUNS', 5),
  };
}

export type TriggerKind = 'forms' | 'cron' | 'webhooks' | 'minutes' | 'changes';

const SWITCH: Record<TriggerKind, { field: keyof WorkflowTriggersConfig; key: string; what: string }> = {
  forms: { field: 'workflowForms', key: 'ACC_WORKFLOW_FORMS', what: 'Forms' },
  cron: { field: 'workflowCron', key: 'ACC_WORKFLOW_CRON', what: 'Cron schedules' },
  webhooks: { field: 'workflowWebhooks', key: 'ACC_WORKFLOW_WEBHOOKS', what: 'Webhooks' },
  minutes: { field: 'workflowMinuteSchedules', key: 'ACC_WORKFLOW_MINUTE_SCHEDULES', what: 'Schedules every few minutes' },
  changes: { field: 'workflowChangeTriggers', key: 'ACC_WORKFLOW_CHANGE_TRIGGERS', what: 'Runs started by board and file changes' },
};

// Read on every call, so a switch changed in Settings stops new runs at once; null while this kind may run.
export function triggerSwitchedOff(config: WorkflowTriggersConfig, kind: TriggerKind): string | null {
  const s = SWITCH[kind];
  if (!config.workflowTriggersV2) return `${s.what} are switched off on this computer (ACC_WORKFLOW_TRIGGERS_V2=0).`;
  return config[s.field] ? null : `${s.what} are switched off on this computer (${s.key}=0).`;
}
