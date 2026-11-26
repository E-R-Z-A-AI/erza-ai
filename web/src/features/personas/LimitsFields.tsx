import { useState } from 'react';
import { PERSONA_DENIABLE, PERSONA_MAY_NOT, type PersonaDeniable, type PersonaListItem } from '../../../../contracts/api.ts';
import { INPUT } from '../../shared/ui.tsx';
import type { Draft } from './personaDraft.ts';

export const MAY_NOT = PERSONA_MAY_NOT;
const SELECT = 'h-9 w-full rounded-[14px] border border-field bg-paper px-2.5 text-body text-ink';

export function LimitsFields({ draft: d, id, personas, onChange }: { draft: Draft; id: string | null; personas: PersonaListItem[]; onChange: (d: Draft) => void }) {
  const [budget, setBudget] = useState(d.limits.budgetUsdPerMonth?.toString() ?? '');
  const flip = (t: PersonaDeniable) => onChange({ ...d, limits: { ...d.limits, denies: d.limits.denies.includes(t) ? d.limits.denies.filter((x) => x !== t) : [...d.limits.denies, t] } });
  return (
    <div className="space-y-4">
      <fieldset className="space-y-1.5">
        <legend className="text-label font-medium text-faint">It may not</legend>
        {PERSONA_DENIABLE.map((t) => (
          <label key={t} className="flex items-center gap-2 text-body text-ink">
            <input type="checkbox" checked={d.limits.denies.includes(t)} onChange={() => flip(t)} className="size-4 accent-live" />{MAY_NOT[t]}
          </label>
        ))}
        <p className="max-w-[72ch] text-note text-muted">ERZA refuses these even where the project allows them. Claude Code and Codex ask ERZA before acting, so the limits are kept by approvals. An agent that does not ask, such as Antigravity, can be kept from changing files and running commands only by working in a throwaway copy of the project, in a workflow step.</p>
      </fieldset>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Then hand the work to
          <select className={SELECT} value={d.next ?? ''} onChange={(e) => onChange({ ...d, next: e.target.value || null })}>
            <option value="">Nobody: it comes back to you</option>
            {personas.filter((p) => p.id !== id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-label font-medium text-faint">Monthly budget, US dollars
          <input className={INPUT} inputMode="decimal" value={budget} placeholder="No budget"
            onChange={(e) => { setBudget(e.target.value); const n = Number(e.target.value); onChange({ ...d, limits: { ...d.limits, budgetUsdPerMonth: e.target.value.trim() && Number.isFinite(n) ? n : null } }); }} />
        </label>
      </div>
    </div>
  );
}
