import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import type { Guard } from '../../../../../../contracts/workflow-agent.ts';
import type { ValidationIssue } from '../../../../../../contracts/workflows.ts';
import { Button } from '../../../../shared/ui.tsx';
import type { Choice } from '../../SchemaForm.tsx';
import { Inline, Row, SELECT } from '../issues.tsx';
import { Segmented } from '../ModeToggle.tsx';
import { CheckEditor } from './CheckEditor.tsx';
import { ACTIONS, actionsFor, moveGuard, newGuard, summary } from './guardModel.ts';

const SIDES = [{ value: 'input', label: 'On input' }, { value: 'output', label: 'On output' }] as const;

// An agent's guards: what is checked before the model reads the request, and before an answer leaves.
export function GuardList({ guards, onChange, profiles, readOnly, issues }: { guards: Guard[]; onChange: (next: Guard[]) => void; profiles: Choice[] | null; readOnly: boolean; issues: (path: string) => ValidationIssue[] }) {
  const put = (i: number, g: Guard) => onChange(guards.map((x, j) => (j === i ? g : x)));
  return (
    <div className="space-y-3">
      <p className="text-note text-muted">A guard checks what goes in, or the answer before it leaves. Each guard picks its own way of checking.</p>
      {guards.length === 0 && <p className="rounded-box border border-dashed border-rule-strong p-3 text-body text-muted">No guards yet. Add one to keep personal data or secrets out, or to make sure the answer has the shape you need.</p>}
      <ul className="space-y-3">
        {guards.map((g, i) => (
          <li key={g.id} data-guard={g.id} className="space-y-3 rounded-panel border border-rule-strong bg-paper p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-body font-medium"><ShieldCheck aria-hidden className="size-4 shrink-0 text-muted" /><span className="truncate">{g.id}</span><span className="truncate text-note font-normal text-muted">{summary([g])}</span></span>
              {!readOnly && <Button tone="quiet" aria-label={`Remove guard ${g.id}`} onClick={() => onChange(guards.filter((_, j) => j !== i))}><Trash2 aria-hidden className="size-4" /></Button>}
            </div>
            <Segmented label={`${g.id}: where it checks`} value={g.on} options={[...SIDES]} disabled={readOnly} onChange={(on) => put(i, moveGuard(g, on))} />
            <CheckEditor id={`guard-${g.id}`} value={g} readOnly={readOnly} profiles={profiles} issues={(p) => issues(`${i}/${p}`)} rules={g.on === 'input' ? ['pii', 'secrets', 'keywords', 'regex', 'topics', 'urls'] : undefined} onChange={(next) => put(i, next)} />
            <Row label="When it fails" htmlFor={`guard-${g.id}-action`} hint={ACTIONS[g.action].hint} issues={issues(`${i}/action`)}>
              <select id={`guard-${g.id}-action`} className={SELECT} disabled={readOnly} value={g.action} onChange={(e) => put(i, { ...g, action: e.target.value as Guard['action'] })}>
                {actionsFor(g.on).map((a) => <option key={a} value={a}>{ACTIONS[a].label}</option>)}
              </select>
            </Row>
            <Inline list={issues(`${i}/id`)} />
          </li>
        ))}
      </ul>
      {!readOnly && <Button icon={Plus} onClick={() => onChange([...guards, newGuard(guards, guards.some((g) => g.on === 'input') ? 'output' : 'input')])}>Add a guard</Button>}
    </div>
  );
}
