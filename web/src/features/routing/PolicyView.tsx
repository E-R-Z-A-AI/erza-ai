import { useState } from 'react';
import { TASK_KINDS, WORK_SIZES, type PolicyPatch, type RoutingPolicyResponse, type TaskKind, type WorkSize } from '../../../../contracts/api.ts';
import { hasWords } from '../../shared/searchWords.ts';
import { SearchBar, useSearch } from '../../shared/SearchBar.tsx';
import { Button, Details, Notice, Panel } from '../../shared/ui.tsx';
import { NeedsConfirm, mergePatch, savePatch, type PolicyChange } from './routingApi.ts';

const SELECT = 'rounded-md border border-rule bg-bubble px-2 py-1 text-body text-ink';

function Cell({ label, short, value, options, onChange }: { label: string; short: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-0.5 text-meta text-muted">
      <span className="sm:sr-only">{short}</span>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={SELECT}>
        {options.map((t) => <option key={t} value={t}>{t}</option>)}
      </select>
    </label>
  );
}

export function PolicyView({ data, onSaved }: { data: RoutingPolicyResponse; onSaved: (next: RoutingPolicyResponse) => void }) {
  const { policy } = data;
  const { query, setQuery, words } = useSearch();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ patch: PolicyPatch; text: string } | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const apply = async (change: PolicyChange) => {
    const patch = mergePatch(data.file.settings, change);
    setError(null);
    try {
      const done = await savePatch(patch, false);
      setNotes(done.warnings.map((w) => w.message));
      setPending(null);
      onSaved(done);
    } catch (e) {
      if (e instanceof NeedsConfirm) setPending({ patch, text: e.message });
      else setError((e as Error).message);
    }
  };
  const confirm = async () => {
    if (!pending) return;
    try { const done = await savePatch(pending.patch, true); setPending(null); onSaved(done); } catch (e) { setError((e as Error).message); }
  };
  const kindShown = (kind: TaskKind) => hasWords(`${kind} floor tier size ${WORK_SIZES.map((z) => policy.table[kind][z]).join(' ')} ${policy.kinds[kind].floor}`, words);
  const ruleShown = (r: { id: string; text: string }) => hasWords(`${r.id} ${r.text} rule`, words);
  const anyKind = TASK_KINDS.some(kindShown);
  const above = (floor: string) => policy.tiers.slice(policy.tiers.indexOf(floor));
  return (
    <Panel label="Routing" title="Routing: who does the work">
      <div className="px-4 py-2.5"><SearchBar value={query} onChange={setQuery} placeholder="Search routing by work kind, tier or rule" label="Search routing policy" /></div>
      {!!words && !anyKind && !policy.rules.some(ruleShown) && <p className="border-b border-rule px-4 py-3 text-body text-muted">No setting matches. Try fewer words.</p>}
      <div className="space-y-2 border-b border-rule px-4 py-2.5 text-body text-muted">
        <p>
          Routing is {data.mode === 'on' ? 'on' : 'off'}. Each kind of work and size starts on a tier. A cell cannot go below its kind's floor, and the rules below raise the floor further.
          {data.mode === 'off' && ' Turn it on in Settings › Agents and models.'}
        </p>
        {data.mode === 'off' && (
          <Details className="border-0 pt-0">
            <p className="text-meta text-muted">Setting: <code>ACC_ROUTING_MODE</code> in Settings › Advanced.</p>
          </Details>
        )}
      </div>
      {data.problem && <Notice tone="bad" title="Your routing file was not used">{data.problem}</Notice>}
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {pending && <Notice tone="warn" title="This loosens a shipped rule" action={<Button onClick={() => void confirm()}>Loosen anyway</Button>}>{pending.text}</Notice>}
      {notes.length > 0 && <Notice tone="warn" title="Saved, with a warning">{notes.join(' ')}</Notice>}
      <ul className="divide-y divide-rule">
        {anyKind && <li aria-hidden className="hidden px-4 pt-2.5 pb-1 text-meta text-muted sm:grid sm:grid-cols-6 sm:gap-2">
          <span>Work</span>
          {WORK_SIZES.map((size: WorkSize) => <span key={size}>Size {size}</span>)}
          <span>Floor</span>
        </li>}
        {TASK_KINDS.filter(kindShown).map((kind: TaskKind) => (
          <li key={kind} className="grid grid-cols-2 gap-2 px-4 py-2.5 sm:grid-cols-6">
            <p className="col-span-2 self-center font-medium text-ink sm:col-span-1">{kind}</p>
            {WORK_SIZES.map((size: WorkSize) => <Cell key={size} label={`${kind} size ${size}`} short={`Size ${size}`} value={policy.table[kind][size]} options={above(policy.kinds[kind].floor)} onChange={(tier) => void apply({ table: { kind, size, tier } })} />)}
            <Cell label={`${kind} floor`} short="Floor" value={policy.kinds[kind].floor} options={policy.tiers} onChange={(tier) => void apply({ floor: { kind, tier } })} />
          </li>
        ))}
      </ul>
      <ul className="divide-y divide-rule border-t border-rule">
        {policy.rules.filter(ruleShown).map((r) => (
          <li key={r.id} className="flex items-start gap-3 px-4 py-2.5 text-body">
            <input type="checkbox" aria-label={r.id} checked={r.on} onChange={(e) => void apply({ rule: { id: r.id, on: e.target.checked } })} className="mt-1" />
            <span className="text-ink">{r.text}</span>
          </li>
        ))}
      </ul>
      <p className="border-t border-rule px-4 py-2.5 text-meta text-muted">
        A pick above the ask tier needs your click and never runs unattended. A project can make rules stricter, never looser.
      </p>
    </Panel>
  );
}
