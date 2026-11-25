import type { TriggerKind } from '../../../shared/config/workflow-triggers.ts';
import { formFields } from './forms/schema.ts';

const KIND: Record<string, TriggerKind> = { 'trigger.webhook': 'webhooks', 'webhook.respond': 'webhooks', 'trigger.form': 'forms', 'form.page': 'forms', 'trigger.file': 'changes' };

// refused: why this kind may not start runs in the workflow's project now; left out, nothing is refused for it.
export interface TriggerFacts { step?: string; refused?: (kind: TriggerKind) => string | null; formMaxFields?: number; inputs: unknown; entryType?: string }

// What the trigger kinds need from this computer's settings, the project and the workflow around them; null when the step may be saved and run.
export function triggerNeed(type: string, config: unknown, f: TriggerFacts): string | null {
  const off = KIND[type] ? f.refused?.(KIND[type]) : null;
  if (off) return `${f.step ? `Step "${f.step}"` : 'This step'} cannot run: ${off}`;
  const max = f.formMaxFields ?? Number.MAX_SAFE_INTEGER;
  if (type === 'trigger.form') { const shape = formFields(f.inputs, max); if ('problem' in shape) return `The form is built from the workflow's inputs: ${shape.problem}`; }
  if (type === 'form.page') {
    if (f.entryType !== 'trigger.form') return 'A form page follows a form: start this workflow with a Form trigger.';
    const c = config as { fields: Record<string, unknown>; required?: string[] };
    const shape = formFields({ type: 'object', properties: c.fields, required: c.required ?? [] }, max);
    if ('problem' in shape) return shape.problem;
  }
  return null;
}
