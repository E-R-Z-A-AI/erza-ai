import type { ProjectTriggers } from '../../../../contracts/api.ts';
import { triggerSwitchedOff, type TriggerKind, type WorkflowTriggersConfig } from '../../shared/config/workflow-triggers.ts';

const OPT_IN: Partial<Record<TriggerKind, { field: keyof ProjectTriggers; what: string }>> = {
  webhooks: { field: 'webhooks', what: 'Webhooks' },
  minutes: { field: 'minuteSchedules', what: 'Schedules every few minutes' },
  changes: { field: 'changes', what: 'Runs started by board and file changes' },
};

// The kill switch first, then the project's own opt-in; null when a trigger of this kind may start a run in this project.
export function triggerRefusal(config: WorkflowTriggersConfig, kind: TriggerKind, project: { triggers?: ProjectTriggers } | undefined): string | null {
  const off = triggerSwitchedOff(config, kind);
  if (off) return off;
  const need = OPT_IN[kind];
  return need && project?.triggers?.[need.field] !== true ? `${need.what} are off in this project: turn them on in Project settings, under Triggers, on this computer.` : null;
}

// A workflow without a project runs in the personal space, which takes the same opt-ins but has no settings page to turn them on.
export const triggerGate = (config: WorkflowTriggersConfig, registry: { get(id: string): { triggers?: ProjectTriggers } | undefined; personalId(): string | null }) =>
  (kind: TriggerKind, projectId: string | null | undefined): string | null => {
    const off = triggerRefusal(config, kind, registry.get(projectId || registry.personalId() || ''));
    const need = OPT_IN[kind];
    if (projectId || !off || !need || triggerSwitchedOff(config, kind)) return off;
    return `${need.what} start runs only in a project that turned them on, and this workflow has no project: choose one under "Runs in project" in the workflow settings, then turn ${need.what.toLowerCase()} on in that project's settings, under Triggers.`;
  };
