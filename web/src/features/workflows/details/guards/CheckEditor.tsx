import { Plus } from 'lucide-react';
import { INPUT, TEXTAREA } from '../../../../shared/ui.tsx';
import type { ValidationIssue } from '../../../../../../contracts/workflows.ts';
import type { Choice } from '../../SchemaForm.tsx';
import { Inline, Row, SELECT } from '../issues.tsx';
import { Segmented } from '../ModeToggle.tsx';
import { addRule, MODES, removeRule, RULES, setMode, setModelPart, setRule, type Check, type Mode, type RuleKind } from './guardModel.ts';
import { RuleEditor } from './RuleEditor.tsx';

export interface CheckEditorProps<T extends Check> {
  value: T;
  onChange: (next: T) => void;
  profiles: Choice[] | null;
  readOnly: boolean;
  // The problems found for this check, with config paths relative to it ("rules", "rules/0/value", "model/profileId").
  issues: (path: string) => ValidationIssue[];
  rules?: RuleKind[];
  id: string;
}

// How one check is written: rules, a model, or both, chosen by the author for this check alone.
export function CheckEditor<T extends Check>({ value, onChange, profiles, readOnly, issues, rules = RULES.map((r) => r.kind), id }: CheckEditorProps<T>) {
  const mode = value.mode;
  const model = value.model;
  const choices = RULES.filter((r) => rules.includes(r.kind));
  return (
    <div className="space-y-3">
      <Row label="Check with" hint={MODES.find((m) => m.value === mode)?.hint}>
        <Segmented label="How to check" value={mode} options={MODES} disabled={readOnly} onChange={(m: Mode) => onChange(setMode(value, m))} />
      </Row>
      {mode !== 'model' && (
        <div className="space-y-2" data-part="rules">
          <div className="text-label font-medium text-faint">Rules</div>
          <ul className="space-y-2">
            {(value.rules ?? []).map((r, i) => (
              <RuleEditor key={i} rule={r} index={i} readOnly={readOnly} problem={issues(`rules/${i}/value`)[0]?.message}
                onChange={(v) => onChange(setRule(value, i, v))} onRemove={() => onChange(removeRule(value, i))} />
            ))}
          </ul>
          <Inline list={issues('rules').filter((i) => /\/rules$/.test(i.pointer))} />
          {!readOnly && (
            <div className="flex items-center gap-2">
              <Plus aria-hidden className="size-4 shrink-0 text-muted" />
              <select aria-label="Add a rule" id={`${id}-add-rule`} className={SELECT} value="" onChange={(e) => e.target.value && onChange(addRule(value, e.target.value as RuleKind))}>
                <option value="">Add a rule…</option>
                {choices.map((r) => <option key={r.kind} value={r.kind}>{r.label}</option>)}
              </select>
            </div>
          )}
        </div>
      )}
      {mode !== 'rules' && model && (
        <div className="space-y-3" data-part="model">
          <Row label="Model that judges" htmlFor={`${id}-model`} issues={issues('model/profileId')} hint="Pick a cheap, fast one; it runs on every check.">
            <select id={`${id}-model`} className={SELECT} disabled={readOnly || !profiles} value={model.profileId} onChange={(e) => onChange(setModelPart(value, { profileId: e.target.value }))}>
              <option value="">{profiles ? 'Choose a model' : 'Loading…'}</option>
              {profiles?.map((p) => <option key={p.value} value={p.value} disabled={p.disabled}>{p.label}</option>)}
              {model.profileId && !profiles?.some((p) => p.value === model.profileId) && <option value={model.profileId}>{model.profileId}</option>}
            </select>
          </Row>
          <Row label="What to look for" htmlFor={`${id}-prompt`} hint="Optional. Say in plain words what should fail the check." issues={issues('model/prompt')}>
            <textarea id={`${id}-prompt`} rows={3} className={TEXTAREA} dir="auto" disabled={readOnly} value={model.prompt ?? ''} onChange={(e) => onChange(setModelPart(value, { prompt: e.target.value }))} />
          </Row>
          <Row label={`Fail at ${Math.round((model.threshold ?? 0) * 100)}% sure`} htmlFor={`${id}-threshold`} hint="The model must be at least this sure before the check fails." issues={issues('model/threshold')}>
            <div className="flex items-center gap-3">
              <input id={`${id}-threshold`} type="range" min={0} max={1} step={0.05} className="min-w-0 flex-1 accent-(--live)" disabled={readOnly} value={model.threshold ?? 0.5} onChange={(e) => onChange(setModelPart(value, { threshold: Number(e.target.value) }))} />
              <input aria-label="Threshold as a number" type="number" min={0} max={1} step={0.05} className={`${INPUT} w-20!`} disabled={readOnly} value={model.threshold ?? ''} onChange={(e) => onChange(setModelPart(value, { threshold: e.target.value === '' ? undefined : Number(e.target.value) }))} />
            </div>
          </Row>
        </div>
      )}
      <Inline list={issues('mode').concat(issues('model').filter((i) => /\/model$/.test(i.pointer)))} />
    </div>
  );
}
