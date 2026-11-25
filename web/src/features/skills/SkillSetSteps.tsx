import { AlertTriangle, ArrowDown, ArrowUp, GripVertical, ListOrdered, Plus, Save, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { SavedSkillSet, SkillSetConflict, SkillSetPlan, SkillSetsResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Bidi, Button, INPUT, cx } from '../../shared/ui.tsx';

export interface SkillSetStepsProps {
  projectId: string;
  order: string[];
  names: ReadonlyMap<string, string>;
  // name: the saved set this order came from; its order stands and ERZA's proposal is not applied over it.
  name: string | null;
  nameChars: number;
  candidates: string[];
  onOrder: (order: string[]) => void;
  onSaved: (sets: SkillSetsResponse, name: string) => void;
}

// A disabled arrow at either end should recede, not gain the boxed look of a disabled action.
const STEP_BUTTON = 'px-2 disabled:border-transparent! disabled:bg-transparent! disabled:opacity-40';
const move = (list: string[], from: number, to: number) => { const next = [...list]; next.splice(to, 0, ...next.splice(from, 1)); return next; };
const sentence = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?…"]$/.test(s) ? '' : '.'}`;

function ConflictNote({ conflict, names }: { conflict: SkillSetConflict; names: ReadonlyMap<string, string> }) {
  return (
    <div role="note" className="rounded-box bg-warn-soft px-3 py-2">
      <div className="flex items-center gap-1.5 text-note text-warn">
        <AlertTriangle aria-hidden className="size-3.5 shrink-0" />
        {conflict.kind === 'same-step' ? 'May do the same step' : 'Rules that may clash'}
      </div>
      <p className="mt-0.5 text-meta text-ink">{conflict.note}</p>
      <dl className="mt-1.5 space-y-1.5">
        {conflict.lines.map((l) => (
          <div key={l.skillId} className="min-w-0">
            <dt className="text-caption text-muted"><Bidi>{names.get(l.skillId) ?? l.skillId}</Bidi></dt>
            <dd className="border-s border-rule-strong ps-2 text-meta text-ink"><Bidi as="span">{l.text}</Bidi></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// The picked skills as ordered steps: ERZA's reason for each place, notes where two may clash, and saving under a name.
export function SkillSetSteps({ projectId, order, names, name, nameChars, candidates, onOrder, onSaved }: SkillSetStepsProps) {
  const [plan, setPlan] = useState<SkillSetPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [draft, setDraft] = useState(name ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const dragged = useRef<number | null>(null);
  const members = [...order].sort().join(',');
  const adopt = useRef(name === null);
  const orderRef = useRef(order);
  orderRef.current = order;

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      const sent = orderRef.current;
      api<SkillSetPlan>(`/api/projects/${projectId}/skill-sets/plan`, { method: 'POST', body: { skills: sent } })
        .then((p) => {
          if (!live) return;
          setPlan(p); setError(null);
          // ERZA proposes once, when the set forms; a person who already moved a step keeps their order.
          if (adopt.current && orderRef.current.join(',') === sent.join(',')) onOrder(p.steps.map((s) => s.id));
          adopt.current = false;
        })
        .catch((e: Error) => { if (live) setError(e.message); });
    }, settings.searchDebounceMs);
    return () => { live = false; clearTimeout(timer); };
  }, [projectId, members]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setDraft(name ?? ''); }, [name]);

  const proposed = plan?.steps.map((s) => s.id) ?? [];
  const current = plan ? proposed.length === order.length && order.every((id) => proposed.includes(id)) : false;
  const differs = current && proposed.some((id, i) => order[i] !== id);
  const unordered = current && plan!.steps.every((s) => s.basis === 'kept');
  const reorder = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    onOrder(move(order, from, to));
    setSaid(`${names.get(order[from]) ?? 'Step'} is now step ${to + 1} of ${order.length}.`);
  };
  const drop = (e: DragEvent, to: number) => { e.preventDefault(); setOver(null); if (dragged.current !== null) reorder(dragged.current, to); dragged.current = null; };

  const save = async () => {
    const label = draft.replace(/\s+/g, ' ').trim();
    if (!label) return;
    setSaving(true); setSaveError(null);
    try {
      const r = await api<SkillSetsResponse>(`/api/projects/${projectId}/skill-sets/${encodeURIComponent(label)}`, { method: 'PUT', body: { skills: order } });
      onSaved(r, label);
      setSaid(`Saved as ${label}.`);
    } catch (e) { setSaveError((e as Error).message); } finally { setSaving(false); }
  };

  return (
    <section aria-label="Steps, in order" className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-caption text-muted">Run as steps, in this order</h3>
        {differs && <button type="button" className="text-meta text-live hover:underline" onClick={() => { onOrder(proposed); setSaid("ERZA's order restored."); }}>Use ERZA's order</button>}
      </div>
      {unordered && <p className="text-meta text-muted">Nothing in these skills' files or kind of work orders them, so the order is yours.</p>}
      <ol className="divide-y divide-rule rounded-box border border-rule bg-sunk">
        {order.map((id, i) => {
          const step = plan?.steps.find((s) => s.id === id);
          const at = proposed.indexOf(id);
          const moved = current && at !== i;
          const label = names.get(id) ?? id;
          return (
            <li key={id} draggable onDragStart={(e) => { dragged.current = i; e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setOver(null)}
              onDragOver={(e) => { e.preventDefault(); setOver(i); }} onDrop={(e) => drop(e, i)}
              className={cx('flex items-start gap-2 px-2 py-2', over === i && dragged.current !== i && 'bg-live-soft')}>
              <GripVertical aria-hidden className="mt-1.5 hidden size-4 shrink-0 cursor-grab text-faint sm:block" />
              <span aria-hidden className="display mt-1 w-4 shrink-0 text-end text-body text-faint">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 pt-1">
                    <Bidi className="font-medium text-ink"><span className="sr-only">Step {i + 1}: </span>{label}</Bidi>
                    {step?.stage && <span className="text-meta text-muted">{step.stage}</span>}
                  </div>
                  <div className="-my-0.5 flex shrink-0 items-center">
                    <Button tone="quiet" icon={ArrowUp} className={STEP_BUTTON} aria-label={`Move ${label} earlier`} disabled={i === 0} onClick={() => reorder(i, i - 1)} />
                    <Button tone="quiet" icon={ArrowDown} className={STEP_BUTTON} aria-label={`Move ${label} later`} disabled={i === order.length - 1} onClick={() => reorder(i, i + 1)} />
                    <Button tone="quiet" icon={X} className={STEP_BUTTON} aria-label={`Drop ${label} from the steps`} onClick={() => { onOrder(order.filter((x) => x !== id)); setSaid(`${label} dropped.`); }} />
                  </div>
                </div>
                <p className="text-meta text-muted">
                  {!step ? (error ? 'ERZA could not read this skill.' : 'Reading the skill…') : moved ? `Placed here by you. ERZA proposed step ${at + 1}: ${step.reason}.` : sentence(step.reason)}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" className="sr-only">{said}</p>
      {candidates.length > 0 && (
        <label className="flex items-center gap-2 text-meta text-muted">
          <Plus aria-hidden className="size-3.5 shrink-0 text-faint" />
          <span className="sr-only">Add a step</span>
          <select value="" onChange={(e) => { if (e.target.value) { onOrder([...order, e.target.value]); setSaid(`${names.get(e.target.value) ?? 'Skill'} added as step ${order.length + 1}.`); } }}
            className="h-8 min-w-0 flex-1 rounded-box border border-field bg-paper px-2 text-body text-ink">
            <option value="">Add a step…</option>
            {candidates.map((id) => <option key={id} value={id}>{names.get(id) ?? id}</option>)}
          </select>
        </label>
      )}
      {error && <p role="status" className="text-meta text-warn">The order could not be checked: {error}</p>}
      {plan?.conflicts.map((c) => <ConflictNote key={`${c.kind}:${c.skills.join(':')}`} conflict={c} names={names} />)}
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor={`set-name-${projectId}`}>Name for this set</label>
        <input id={`set-name-${projectId}`} dir="auto" value={draft} maxLength={nameChars} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save(); } }}
          placeholder="Name this set to reuse it" className={cx(INPUT, 'h-8 min-w-0 flex-1 basis-40')} />
        <Button icon={Save} busy={saving} disabled={!draft.trim() || (name !== null && draft.trim() === name)} onClick={() => void save()}>{name && draft.trim() === name ? 'Saved' : 'Save this set'}</Button>
      </div>
      {saveError && <p role="alert" className="text-meta text-bad">The set was not saved: {saveError}</p>}
    </section>
  );
}

// The project's saved sets: one press fills the steps in the saved order; skills no longer turned on are left out.
export function SavedSets({ projectId, sets, enabled, onUse, onChanged }: { projectId: string; sets: SavedSkillSet[]; enabled: ReadonlyMap<string, string>; onUse: (set: SavedSkillSet) => void; onChanged: (sets: SkillSetsResponse) => void }) {
  const [error, setError] = useState<string | null>(null);
  const remove = (set: SavedSkillSet) => api<SkillSetsResponse>(`/api/projects/${projectId}/skill-sets/${encodeURIComponent(set.name)}`, { method: 'DELETE' })
    .then((r) => { setError(null); onChanged(r); }).catch((e: Error) => setError(e.message));
  return (
    <div className="space-y-1">
      <ul aria-label="Saved sets" className="flex flex-wrap gap-1.5">
        {sets.map((s) => {
          const missing = s.skills.filter((id) => !enabled.has(id)).length;
          return (
            <li key={s.name} className="inline-flex max-w-full items-center rounded-box border border-rule bg-paper">
              <button type="button" onClick={() => onUse(s)} aria-label={`Use the saved set ${s.name}, ${s.skills.length} steps${missing ? `, ${missing} no longer turned on` : ''}`}
                className="inline-flex h-8 min-w-0 items-center gap-1.5 ps-2.5 pe-1.5 text-note text-ink hover:text-live">
                <ListOrdered aria-hidden className="size-3.5 shrink-0 text-faint" /><Bidi className="truncate">{s.name}</Bidi>
                <span aria-hidden className="text-meta font-normal text-faint">{missing ? `${s.skills.length - missing}/${s.skills.length}` : s.skills.length}</span>
              </button>
              <button type="button" aria-label={`Remove the saved set ${s.name}`} onClick={() => void remove(s)} className="inline-flex size-8 items-center justify-center text-faint hover:text-bad">
                <Trash2 aria-hidden className="size-3.5" />
              </button>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="text-meta text-bad">The set was not removed: {error}</p>}
    </div>
  );
}
