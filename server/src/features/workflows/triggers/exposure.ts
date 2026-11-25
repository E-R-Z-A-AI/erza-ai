import type { WorkflowDefinition } from '../../../../../contracts/workflows.ts';
import type { RunStore } from '../engine/run-store.ts';
import { FormConfig } from '../nodes/trigger/form/spec.ts';
import { WebhookConfig } from '../nodes/trigger/webhook/spec.ts';
import type { TriggerKind } from '../../../shared/config/workflow-triggers.ts';
import type { WorkflowStore } from '../store.ts';

function entryExposed(def: WorkflowDefinition): TriggerKind | null {
  const entry = def.nodes.find((n) => n.id === def.entry);
  if (entry?.type === 'trigger.webhook') { const p = WebhookConfig.safeParse(entry.config ?? {}); return p.success && p.data.mode === 'token' && p.data.exposure === 'token' ? 'webhooks' : null; }
  if (entry?.type === 'trigger.form') { const p = FormConfig.safeParse(entry.config ?? {}); return p.success && p.data.access === 'token' && p.data.exposure === 'token' ? 'forms' : null; }
  return null;
}

// Whether a tunnel host may reach this workflow (its published version) or this run (the version it runs); anything unreadable,
// switched off or not taken by its project is not exposed.
export function exposure(d: { gate: (kind: TriggerKind, projectId: string | undefined) => string | null; workflows: Pick<WorkflowStore, 'get' | 'version'>; runs: Pick<RunStore, 'get'> }) {
  const open = (def: WorkflowDefinition): boolean => { const kind = entryExposed(def); return !!kind && d.gate(kind, def.settings?.projectId) === null; };
  return async (ref: { workflowId: string } | { runId: string }): Promise<boolean> => {
    if ('runId' in ref) {
      const run = await d.runs.get(ref.runId);
      return !!run && open((await d.workflows.version(run.workflowId, run.versionId)).definition);
    }
    const found = await d.workflows.get(ref.workflowId).catch(() => null);
    const vid = found?.workflow.publishedVersionId;
    return !!vid && found.workflow.active !== false && open((await d.workflows.version(ref.workflowId, vid)).definition);
  };
}
