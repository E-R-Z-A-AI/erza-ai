import type { StepExpects as Expects, ValidationIssue } from '../../../../../contracts/workflows.ts';
import { TEXTAREA } from '../../../shared/ui.tsx';
import { Inline, Row } from './issues.tsx';

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

export function expectsFrom(files: string, state: string, fresh: boolean): Expects | undefined {
  const f = lines(files);
  const s = lines(state);
  return f.length || s.length ? { ...(f.length ? { files: f, ...(fresh ? { fresh } : {}) } : {}), ...(s.length ? { state: s } : {}) } : undefined;
}

export function StepExpects({ id, value, readOnly, issues, onChange, files: filesShown = true }: { files?: boolean; id: string; value: Expects | undefined; readOnly: boolean; issues: ValidationIssue[]; onChange: (v: Expects | undefined) => void }) {
  const files = (value?.files ?? []).join('\n');
  const state = (value?.state ?? []).join('\n');
  const fresh = value?.fresh === true;
  return (
    <div className="space-y-2">
      {filesShown && (
        <>
          <Row label="Files it must produce" htmlFor={`wf-${id}-expects-files`} hint="One path per line, inside the project; * matches several files. After the step, each must exist and not be empty, or the step fails.">
            <textarea key={files} id={`wf-${id}-expects-files`} data-field="expects-files" rows={2} className={TEXTAREA} disabled={readOnly} defaultValue={files} placeholder="docs/ai/PRD.md" spellCheck={false}
              onBlur={(e) => onChange(expectsFrom(e.target.value, state, fresh))} />
          </Row>
          <label className="flex items-center gap-2 text-body text-ink">
            <input type="checkbox" data-field="expects-fresh" disabled={readOnly} checked={fresh} onChange={(e) => onChange(expectsFrom(files, state, e.target.checked))} />
            Only count files this step changed
          </label>
        </>
      )}
      <Row label="Saved answers it must set" htmlFor={`wf-${id}-expects-state`} hint="One saved-answer name per line. Each must hold something after the step.">
        <textarea key={state} id={`wf-${id}-expects-state`} data-field="expects-state" rows={2} className={TEXTAREA} disabled={readOnly} defaultValue={state} spellCheck={false}
          onBlur={(e) => onChange(expectsFrom(files, e.target.value, fresh))} />
      </Row>
      <Inline list={issues} />
    </div>
  );
}
