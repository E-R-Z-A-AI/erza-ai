import { DONE_WHEN_MAX, type ValidationIssue } from '../../../../../contracts/workflows.ts';
import { TEXTAREA } from '../../../shared/ui.tsx';
import { Inline, Row } from './issues.tsx';

export function StepDoneWhen({ id, value, readOnly, issues, onChange }: { id: string; value: string | undefined; readOnly: boolean; issues: ValidationIssue[]; onChange: (v: string | undefined) => void }) {
  return (
    <Row label="Done when" htmlFor={`wf-${id}-done-when`} hint="One line saying what a finished answer looks like. A separate checker, with no tools, reads only this line and the answer; if it is not met, or cannot check, the step fails.">
      <textarea key={value ?? ''} id={`wf-${id}-done-when`} data-field="done-when" rows={4} maxLength={DONE_WHEN_MAX} className={TEXTAREA} disabled={readOnly} defaultValue={value ?? ''} placeholder="The answer names the file it wrote"
        onBlur={(e) => onChange(e.target.value)} />
      <Inline list={issues} />
    </Row>
  );
}
