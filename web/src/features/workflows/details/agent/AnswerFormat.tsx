import { Plus, X } from 'lucide-react';
import type { ValidationIssue } from '../../../../../../contracts/workflows.ts';
import { Button, INPUT, cx } from '../../../../shared/ui.tsx';
import { Inline, Row, SELECT } from '../issues.tsx';
import type { FormProps } from '../forms.ts';
import { FIELD_KINDS, FIELD_NAME, PRESETS, fieldsOf, structured, type AnswerField, type FieldKind } from './answerFormat.ts';
import type { AgentConfig } from './agentModel.ts';

interface Props { plain?: boolean; config: AgentConfig; update: (c: AgentConfig) => void; f: FormProps; at: (path: string) => ValidationIssue[] }

const check = 'size-4 mt-0.5 shrink-0';
const FIRST: AnswerField[] = [{ name: 'answer', kind: 'text' }];

export function AnswerFormat({ config, update, f, at, plain = false }: Props) {
  const ro = f.ctx.readOnly;
  const format = config.format?.kind === 'structured' ? config.format : null;
  const fields = format ? fieldsOf(format.schema) : null;
  const setFields = (next: AnswerField[]) => update({ ...config, format: structured(next) });
  const patch = (i: number, p: Partial<AnswerField>) => setFields((fields ?? []).map((x, j) => (j === i ? { ...x, ...p } : x)));
  const unique = (base: string) => { const names = new Set((fields ?? []).map((x) => x.name)); for (let n = 1; ; n++) { const name = n === 1 ? base : `${base}${n}`; if (!names.has(name)) return name; } };
  return (
    <div className="space-y-4" data-answer-format>
      <fieldset className="space-y-1.5">
        <legend className="text-label font-medium text-faint">Answer</legend>
        <label className="flex items-start gap-2 text-body"><input type="radio" name={`wf-${f.node}-format`} data-format="text" className={check} disabled={ro} checked={!format} onChange={() => { const { format: _gone, ...rest } = config; update(rest as AgentConfig); }} />
          <span>Text<span className="block text-note text-muted">Whatever the model writes, kept as it is.</span></span></label>
        <label className="flex items-start gap-2 text-body"><input type="radio" name={`wf-${f.node}-format`} data-format="structured" className={check} disabled={ro} checked={!!format} onChange={() => update({ ...config, format: structured(FIRST) })} />
          <span>Fields<span className="block text-note text-muted">The model fills in the fields you define, checked before the step finishes. Later steps pick each field.</span></span></label>
      </fieldset>
      {format && (
        <div className="space-y-2 rounded-box border border-rule-strong bg-paper p-2.5">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Start from">
            <span className="text-note text-muted">Start from</span>
            {PRESETS.map((p) => <Button key={p.id} tone="quiet" data-preset={p.id} disabled={ro} onClick={() => setFields(p.fields)}>{p.label}</Button>)}
          </div>
          {fields ? (
            <ul className="space-y-2">
              {fields.map((x, i) => (
                <li key={i} data-field-row={x.name} className="flex flex-wrap items-center gap-1.5">
                  <input aria-label={`Field ${i + 1} name`} data-field-name className={cx(INPUT, 'min-w-0 flex-1', !FIELD_NAME.test(x.name) && 'border-bad')} disabled={ro} autoComplete="off" value={x.name} onChange={(e) => patch(i, { name: e.target.value })} />
                  <select aria-label={`Field ${i + 1} type`} className={cx(SELECT, 'w-36')} disabled={ro} value={x.kind} onChange={(e) => patch(i, { kind: e.target.value as FieldKind, ...(e.target.value === 'choice' ? { options: x.options ?? ['yes', 'no'] } : {}) })}>
                    {FIELD_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                  </select>
                  {!ro && <Button tone="quiet" aria-label={`Remove field ${x.name}`} disabled={fields.length < 2} onClick={() => setFields(fields.filter((_, j) => j !== i))}><X aria-hidden className="size-4" /></Button>}
                  {x.kind === 'choice' && (
                    <input aria-label={`Choices for ${x.name}`} className={cx(INPUT, 'basis-full')} disabled={ro} autoComplete="off" placeholder="approve, reject" defaultValue={(x.options ?? []).join(', ')} key={(x.options ?? []).join('|')}
                      onBlur={(e) => patch(i, { options: e.target.value.split(',').map((o) => o.trim()).filter(Boolean) })} />
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="text-note text-muted">This answer uses a schema with more than simple fields. Choose a starting point to replace it, or switch back to Text.</p>}
          {fields && !ro && <Button icon={Plus} tone="quiet" data-add-field onClick={() => setFields([...fields, { name: unique('field'), kind: 'text' }])}>Add a field</Button>}
          {fields?.some((x) => !FIELD_NAME.test(x.name)) && <p className="text-note font-medium text-bad">A field name is a letter or underscore, then letters, digits or underscores.</p>}
          <Inline list={at('format')} />
        </div>
      )}
      {!plain && <div className="space-y-1.5">
        <label className="flex items-start gap-2 text-body"><input type="checkbox" data-unsure className={check} disabled={ro} checked={!!config.unsure}
          onChange={(e) => { const { unsure: _u, reason: _r, ...rest } = config; update((e.target.checked ? { ...rest, unsure: true, reason: `${config.output || 'answer'}_unsure` } : rest) as AgentConfig); }} />
          <span>Let the agent say when it is not sure<span className="block text-note text-muted">The step gets an unsure exit for a person or another step. With nothing connected to it, the run goes on and the step is marked Unsure.</span></span></label>
        {config.unsure && (
          <Row label="Keep the reason as" htmlFor={`wf-${f.node}-reason`} hint="Empty when the agent was sure." issues={at('reason')}>
            <input id={`wf-${f.node}-reason`} data-field="reason" className={INPUT} disabled={ro} autoComplete="off" value={config.reason ?? ''} onChange={(e) => update({ ...config, reason: e.target.value || undefined } as AgentConfig)} />
          </Row>
        )}
      </div>}
    </div>
  );
}
