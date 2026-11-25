import { Plus, X } from 'lucide-react';
import type { GuardRule } from '../../../../../../contracts/workflow-agent.ts';
import { Button, INPUT } from '../../../../shared/ui.tsx';
import { SELECT } from '../issues.tsx';
import { fieldsOf, listsOf, ruleInfo, ruleProblem, schemaOf, toLists, type Field } from './guardModel.ts';
import { WordList } from './WordList.tsx';

const FIELD_TYPES: Field['type'][] = ['text', 'number', 'yes or no', 'list', 'object'];
const words = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function Fields({ value, onChange, readOnly }: { value: unknown; onChange: (v: unknown) => void; readOnly: boolean }) {
  const fields = fieldsOf(value);
  if (fields === null) return <p className="text-note text-muted">This shape was written by hand and is kept as it is. <Button tone="quiet" disabled={readOnly} onClick={() => onChange(schemaOf([]))}>Start a new shape</Button></p>;
  const put = (next: Field[]) => onChange(schemaOf(next));
  return (
    <div className="space-y-1.5">
      {fields.map((f, i) => (
        <div key={i} className="flex items-center gap-2">
          <input aria-label={`Field ${i + 1} name`} className={`${INPUT} min-w-0`} disabled={readOnly} autoComplete="off" value={f.name} onChange={(e) => put(fields.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <select aria-label={`Field ${i + 1} type`} className={`${SELECT} w-32! shrink-0`} disabled={readOnly} value={f.type} onChange={(e) => put(fields.map((x, j) => (j === i ? { ...x, type: e.target.value as Field['type'] } : x)))}>
            {FIELD_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
          {!readOnly && <Button tone="quiet" aria-label={`Remove field ${i + 1}`} onClick={() => put(fields.filter((_, j) => j !== i))}><X aria-hidden className="size-4" /></Button>}
        </div>
      ))}
      {!readOnly && <Button icon={Plus} onClick={() => put([...fields, { name: `field${fields.length + 1}`, type: 'text' }])}>Add a field</Button>}
    </div>
  );
}

export function RuleEditor({ rule, index, onChange, onRemove, readOnly, problem }: { rule: GuardRule; index: number; onChange: (value: unknown) => void; onRemove: () => void; readOnly: boolean; problem?: string }) {
  const info = ruleInfo(rule.kind);
  const lists = listsOf(rule.value);
  const own = ruleProblem(rule);
  return (
    <li data-rule={rule.kind} className="space-y-2 rounded-box border border-rule bg-sunk/50 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><div className="text-body font-medium">{info.label}</div><div className="text-note text-muted">{info.hint}</div></div>
        {!readOnly && <Button tone="quiet" aria-label={`Remove rule ${index + 1}: ${info.label}`} onClick={onRemove}><X aria-hidden className="size-4" /></Button>}
      </div>
      {rule.kind === 'keywords' && <WordList label="Words" words={words(rule.value)} onChange={onChange} readOnly={readOnly} />}
      {rule.kind === 'regex' && <input aria-label="Pattern" className={`${INPUT} font-mono`} dir="ltr" spellCheck={false} disabled={readOnly} value={typeof rule.value === 'string' ? rule.value : ''} onChange={(e) => onChange(e.target.value)} placeholder="\bpassword\b" />}
      {(rule.kind === 'topics' || rule.kind === 'urls') && (
        <div className="grid gap-2 sm:grid-cols-2">
          <div><div className="mb-1 text-note font-medium text-faint">Allowed</div><WordList label="Allowed" words={lists.allow ?? []} onChange={(allow) => onChange(toLists({ ...lists, allow }))} readOnly={readOnly} placeholder={rule.kind === 'urls' ? 'docs.example.com' : 'billing'} /></div>
          <div><div className="mb-1 text-note font-medium text-faint">Not allowed</div><WordList label="Not allowed" words={lists.deny ?? []} onChange={(deny) => onChange(toLists({ ...lists, deny }))} readOnly={readOnly} placeholder={rule.kind === 'urls' ? 'bit.ly' : 'politics'} /></div>
        </div>
      )}
      {rule.kind === 'schema' && <Fields value={rule.value} onChange={onChange} readOnly={readOnly} />}
      {(problem ?? own) && <p role="alert" className="text-note font-medium text-bad">{problem ?? own}</p>}
    </li>
  );
}
