import { Plus, X } from 'lucide-react';
import { Button, INPUT } from '../../../../shared/ui.tsx';
import type { FormContext } from '../../SchemaForm.tsx';
import { SELECT } from '../issues.tsx';

type Member = { personaId: string; writes?: string[]; ownLimits?: boolean };
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

// A dispatcher's members: who may be handed work, what each may write, and the per-member exception the person approves at publish.
export function MembersField({ id, value, onChange, ctx }: { id: string; value: unknown; onChange: (v: Member[]) => void; ctx: FormContext }) {
  const members = (Array.isArray(value) ? value : []) as Member[];
  const put = (i: number, patch: Partial<Member>) => onChange(members.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  return (
    <div className="space-y-2" id={id}>
      <ul className="space-y-2">
        {members.map((m, i) => (
          <li key={i} className="space-y-1.5 rounded-box border border-rule-strong bg-paper p-2.5">
            <div className="flex items-center gap-2">
              <select aria-label={`Member ${i + 1}`} data-field={i === 0 ? 'members' : undefined} className={SELECT} disabled={ctx.readOnly || !ctx.personas} value={m.personaId} onChange={(e) => put(i, { personaId: e.target.value })}>
                <option value="">Choose a persona</option>
                {ctx.personas?.map((p) => <option key={p.value} value={p.value} disabled={p.disabled}>{p.label}</option>)}
              </select>
              {!ctx.readOnly && <Button tone="quiet" aria-label={`Remove member ${i + 1}`} disabled={members.length <= 1} onClick={() => onChange(members.filter((_, j) => j !== i))}><X aria-hidden className="size-4" /></Button>}
            </div>
            <input aria-label={`Member ${i + 1}: files it may write`} className={INPUT} disabled={ctx.readOnly} placeholder="src/**, docs/*.md (empty: writes nothing)" value={(m.writes ?? []).join(', ')}
              onChange={(e) => put(i, { writes: list(e.target.value) })} />
            <label className="flex items-start gap-2 text-note text-ink">
              <input type="checkbox" className="mt-0.5 size-4" disabled={ctx.readOnly} checked={m.ownLimits === true} onChange={(e) => put(i, { ownLimits: e.target.checked || undefined })} />
              <span>Uses its own limits instead of also carrying the lead's refusals. You approve this when you publish; risky acts still ask you.</span>
            </label>
          </li>
        ))}
      </ul>
      {!ctx.readOnly && <Button icon={Plus} disabled={members.length >= 20} onClick={() => onChange([...members, { personaId: '' }])}>Add a member</Button>}
    </div>
  );
}
