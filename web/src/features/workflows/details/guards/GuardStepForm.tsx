import type { ValidationIssue } from '../../../../../../contracts/workflows.ts';
import { ValueField } from '../ValueField.tsx';
import { issuesAt, Row, SELECT } from '../issues.tsx';
import type { FormProps } from '../forms.ts';
import { ACTIONS, type Check } from './guardModel.ts';
import { CheckEditor } from './CheckEditor.tsx';
import { INPUT } from '../../../../shared/ui.tsx';

interface GuardConfig extends Check { value?: unknown; action: 'check' | 'sanitize'; output?: string; reason?: string }

// The Guard step: what to check, how, and what happens to the text. Pass and fail are its two exits on the canvas.
export function GuardStepForm({ node, config, onChange, picks, run, ctx, issues }: FormProps) {
  const c = { mode: 'rules', action: 'check', ...config } as GuardConfig;
  const at = (p: string): ValidationIssue[] => issuesAt(issues, node, p);
  const set = (patch: Partial<GuardConfig>) => {
    const next = { ...config, ...patch } as Record<string, unknown>;
    for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === '') delete next[k];
    onChange(next);
  };
  return (
    <div className="space-y-4">
      <Row label="Value to check" htmlFor={`wf-${node}-value`} issues={at('value')}>
        <ValueField key={node} id={`wf-${node}-value`} field="value" label="Value to check" stored="expression" expressionOnly value={c.value} onChange={(v) => set({ value: v })} picks={picks} run={run} readOnly={ctx.readOnly} />
      </Row>
      <CheckEditor id={`wf-${node}`} value={c} readOnly={ctx.readOnly} profiles={ctx.profiles} issues={at} onChange={(next) => set(next as Partial<GuardConfig>)} />
      <Row label="What it does" htmlFor={`wf-${node}-action`} hint={`${ACTIONS[c.action].hint} The step has two exits, pass and fail.`} issues={at('action')}>
        <select id={`wf-${node}-action`} data-field="action" className={SELECT} disabled={ctx.readOnly} value={c.action} onChange={(e) => set({ action: e.target.value as GuardConfig['action'] })}>
          <option value="check">{ACTIONS.check.label}</option><option value="sanitize">{ACTIONS.sanitize.label}</option>
        </select>
      </Row>
      {c.action === 'sanitize' && (
        <Row label="Keep the cleaned text as" htmlFor={`wf-${node}-output`} hint="A name later steps use to find the masked text." issues={at('output')}>
          <input id={`wf-${node}-output`} data-field="output" className={INPUT} disabled={ctx.readOnly} autoComplete="off" value={c.output ?? ''} onChange={(e) => set({ output: e.target.value })} />
        </Row>
      )}
      <Row label="Keep the reason as" htmlFor={`wf-${node}-reason`} hint="Optional. Fail carries the reason to the next step through this name." issues={at('reason')}>
        <input id={`wf-${node}-reason`} data-field="reason" className={INPUT} disabled={ctx.readOnly} autoComplete="off" value={c.reason ?? ''} onChange={(e) => set({ reason: e.target.value })} />
      </Row>
    </div>
  );
}
