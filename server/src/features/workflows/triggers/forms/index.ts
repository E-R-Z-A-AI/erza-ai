import type { Config } from '../../../../shared/config.ts';
import { triggerSwitchedOff } from '../../../../shared/config/workflow-triggers.ts';
import type { Scope } from '../../../access/index.ts';
import type { RunStore } from '../../engine/run-store.ts';
import type { RunService } from '../../engine/service.ts';
import type { WorkflowStore } from '../../store.ts';
import { formRoutes, type FormDeps } from './routes.ts';
import { FormSigner, formKey } from './signer.ts';

export interface FormWiring {
  workflows: Pick<WorkflowStore, 'get' | 'version'>;
  runs: Pick<RunService, 'start' | 'resumeEvent'>;
  store: Pick<RunStore, 'get' | 'interruptsOf'>;
  vault: { resolve(name: string, scope: Scope): Promise<string | null>; put(name: string, value: string, scope: Scope): Promise<void> };
  audit?: FormDeps['audit'];
  scope: Scope;
}

// The key's vault name carries a colon, which no workflow's {{secret.…}} reference can spell.
export function formRoutesFor(config: Config, d: FormWiring) {
  const name = `system:${config.formKeyName}`;
  const key = formKey({ resolve: () => d.vault.resolve(name, d.scope), put: (v) => d.vault.put(name, v, d.scope) });
  return formRoutes({
    enabled: () => triggerSwitchedOff(config, 'forms') === null, scope: d.scope, workflows: d.workflows, runs: d.runs, store: d.store, signer: new FormSigner(key, config.formCsrfTtlMs),
    secret: (name, scope) => d.vault.resolve(name, scope), publicHosts: config.publicHosts, ...(d.audit ? { audit: d.audit } : {}),
    settings: { maxFields: config.formMaxFields, fieldChars: config.formFieldChars, textareaChars: config.formTextareaChars, stepWaitMs: config.formStepWaitMs, pollMs: config.workflowWebhookReplyPollMs, bodyBytes: config.workflowWebhookBodyBytes, bodyTimeoutMs: config.workflowWebhookBodyTimeoutMs },
  });
}
