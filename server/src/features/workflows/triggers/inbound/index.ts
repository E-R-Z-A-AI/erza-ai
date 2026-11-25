import type { Config } from '../../../../shared/config.ts';
import { socketAddress } from '../../../../shared/rate-limit.ts';
import type { RunStore } from '../../engine/run-store.ts';
import type { WorkflowStore } from '../../store.ts';
import { FailLock } from './fail-lock.ts';
import type { InboundV2 } from './pipeline.ts';
import { ReplyWaiter } from './respond.ts';

// The token and service modes, GET and the reply; the kill switches and project opt-ins are checked per call by the pipeline.
export function inboundV2(config: Config, d: { runs: Pick<RunStore, 'get'>; workflows: Pick<WorkflowStore, 'version'>; verifyService?: InboundV2['verifyService'] }): InboundV2 {
  return {
    queryKeys: config.workflowWebhookQueryKeys, dedupeMs: config.workflowWebhookDedupeMs, source: socketAddress,
    lock: new FailLock({ limit: config.workflowWebhookFailLimit, windowMs: config.workflowWebhookFailWindowMs, lockoutMs: config.workflowWebhookLockoutMs, maxKeys: config.workflowWebhookRateKeys }),
    ...(d.verifyService ? { verifyService: d.verifyService } : {}),
    reply: { waiter: new ReplyWaiter({ runs: d.runs, workflows: d.workflows, pollMs: config.workflowWebhookReplyPollMs, maxWaiting: config.workflowWebhookReplyMaxWaiting }), maxMs: config.workflowWebhookReplyMaxMs },
  };
}
