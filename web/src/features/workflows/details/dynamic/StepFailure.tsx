import { Copy } from 'lucide-react';
import type { WorkflowDefinition, WorkflowNode } from '../../../../../../contracts/workflows.ts';
import type { WorkflowSettingsPatch } from '../../nodeSettings.ts';
import { toast } from '../../../../shared/toast.tsx';
import { Button, INPUT } from '../../../../shared/ui.tsx';
import { Row, SELECT } from '../issues.tsx';
import type { RunData } from '../valuePicker.ts';
import { ProjectSelect, WorkflowSelect } from './fields.tsx';

type OnError = WorkflowNode['onError'];
const mode = (v: OnError): 'fail' | 'continue' | 'route' => (typeof v === 'object' ? 'route' : (v ?? 'fail'));
const port = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 32);

// What happens when this step fails: stop the run, carry on without its answer, or leave through an exit of its own.
export function StepFailure({ value, onChange, readOnly, id }: { value: OnError; onChange: (v: OnError) => void; readOnly: boolean; id: string }) {
  const m = mode(value);
  return (
    <div className="space-y-2">
      <Row label="If this step fails" htmlFor={`wf-${id}-onerror`} hint={m === 'fail' ? 'The run stops and fails.' : m === 'continue' ? 'The run goes on to the next step as if nothing was kept.' : 'The step gets an extra exit; connect it to what should happen.'}>
        <select id={`wf-${id}-onerror`} data-field="onError" className={SELECT} disabled={readOnly} value={m} onChange={(e) => onChange(e.target.value === 'route' ? { route: 'error' } : e.target.value === 'continue' ? 'continue' : undefined)}>
          <option value="fail">Fail the run</option><option value="continue">Carry on</option><option value="route">Go down an error exit</option>
        </select>
      </Row>
      {typeof value === 'object' && (
        <Row label="Name of the error exit" htmlFor={`wf-${id}-route`}>
          <input id={`wf-${id}-route`} className={INPUT} disabled={readOnly} autoComplete="off" value={value.route} onChange={(e) => onChange({ route: port(e.target.value) })} />
        </Row>
      )}
    </div>
  );
}

// Where a wait for an event can be called once a run has reached it.
export function ResumeAddress({ keyName, run, node }: { keyName: unknown; run: RunData | null; node: string }) {
  const path = typeof keyName === 'string' && run ? run.values[keyName] : undefined;
  const url = typeof path === 'string' ? `${window.location.origin}${path}` : null;
  return (
    <div data-resume className="space-y-1">
      <div className="text-label font-medium text-faint">Resume address</div>
      {url ? (
        <div className="flex items-center gap-2">
          <code dir="ltr" className="min-w-0 flex-1 break-all rounded-box bg-sunk px-2 py-1 font-mono text-note">{url}</code>
          <Button tone="quiet" icon={Copy} aria-label="Copy the resume address" onClick={() => { void navigator.clipboard?.writeText(url); toast({ title: 'Address copied' }); }} />
        </div>
      ) : <p className="text-note text-muted">Each run has its own address, shown here after a run reaches “{node}”. Name a place to keep it above (Keep the address as) so later steps can pass it on.</p>}
    </div>
  );
}

export function WorkflowSettings({ def, workflowId, readOnly, onChange }: { def: WorkflowDefinition; workflowId: string; readOnly: boolean; onChange: (patch: WorkflowSettingsPatch) => void }) {
  return (
    <section aria-label="Workflow settings" className="space-y-3">
      <Row label="Runs in project" htmlFor="wf-project" hint="Where its runs work: chats, files and project knowledge come from this project, and webhooks follow this project's Triggers settings.">
        <ProjectSelect id="wf-project" value={def.settings?.projectId ?? ''} empty="No project" readOnly={readOnly} onChange={(v) => onChange({ projectId: v || undefined })} />
      </Row>
      <Row label="When a run fails, start" htmlFor="wf-error-workflow" hint="Another published workflow that receives the failure: the run, the step and the message. It never starts another error workflow.">
        <WorkflowSelect id="wf-error-workflow" value={def.settings?.errorWorkflowId ?? ''} except={workflowId} empty="Nothing" readOnly={readOnly} onChange={(v) => onChange({ errorWorkflowId: v || undefined })} />
      </Row>
    </section>
  );
}
