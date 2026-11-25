import { Plus, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ProjectsResponse } from '../../../../../../contracts/api.ts';
import { INBOX_KINDS, INBOX_KIND_WORDS } from '../../../../../../contracts/inbox.ts';
import type { WorkflowsResponse } from '../../../../../../contracts/workflows.ts';
import { Button, INPUT } from '../../../../shared/ui.tsx';
import { useResource } from '../../../../shared/useResource.ts';
import { SELECT } from '../issues.tsx';
import type { PickValue, RunData } from '../valuePicker.ts';
import { ValueField } from '../ValueField.tsx';

type Case = { name: string; description: string };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[^a-z]+/, '');

// The AI router's cases: a name that becomes an exit, and a line telling the model when to choose it.
// optional: a persona step's exits, none or at least two, so clearing removes them all.
export function CasesField({ id, value, onChange, readOnly, optional = false }: { id: string; value: unknown; onChange: (v: Case[] | undefined) => void; readOnly: boolean; optional?: boolean }) {
  const cases = (Array.isArray(value) ? value : []) as Case[];
  const fewest = optional ? 2 : 1;
  const blank = (n: number) => ({ name: `case${n}`, description: '' });
  const put = (i: number, patch: Partial<Case>) => onChange(cases.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  return (
    <div className="space-y-2" id={id}>
      <ul className="space-y-2">
        {cases.map((c, i) => (
          <li key={i} data-case={c.name} className="space-y-1.5 rounded-box border border-rule-strong bg-paper p-2.5">
            <div className="flex items-center gap-2">
              <input aria-label={`Case ${i + 1} name`} data-field={i === 0 ? 'cases' : undefined} className={`${INPUT} font-medium`} disabled={readOnly} autoComplete="off" value={c.name} onChange={(e) => put(i, { name: slug(e.target.value) })} />
              {!readOnly && <Button tone="quiet" aria-label={`Remove case ${c.name || i + 1}`} disabled={cases.length <= fewest} onClick={() => onChange(cases.filter((_, j) => j !== i))}><X aria-hidden className="size-4" /></Button>}
            </div>
            <input aria-label={`Case ${i + 1}: when to choose it`} className={INPUT} dir="auto" disabled={readOnly} autoComplete="off" placeholder="Choose this when the message asks for money back" value={c.description} onChange={(e) => put(i, { description: e.target.value })} />
          </li>
        ))}
      </ul>
      {cases.length > 0 && <p className="text-note text-muted">Anything that fits none of these takes the “default” exit.</p>}
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button icon={Plus} disabled={cases.length >= 20} onClick={() => onChange(optional && !cases.length ? [blank(1), blank(2)] : [...cases, blank(cases.length + 1)])}>{optional && !cases.length ? 'Add exits' : 'Add a case'}</Button>
          {optional && cases.length > 0 && <Button tone="quiet" onClick={() => onChange(undefined)}>No exits</Button>}
        </div>
      )}
    </div>
  );
}

type Entry = unknown;

// Name and value rows where each value is a value from earlier steps, or text; a map also offers its own item and index.
export function MappingField({ id, label, value, onChange, picks, run, readOnly, extra = [] }: { id: string; label: string; value: unknown; onChange: (v: Record<string, Entry>) => void; picks: PickValue[]; run: RunData | null; readOnly: boolean; extra?: PickValue[] }) {
  const rows = Object.entries((value && typeof value === 'object' ? value : {}) as Record<string, Entry>);
  const rename = (i: number, name: string) => onChange(Object.fromEntries(rows.map(([k, v], j) => (j === i ? [name, v] : [k, v]))));
  const put = (i: number, v: Entry) => onChange(Object.fromEntries(rows.map(([k, x], j) => (j === i ? [k, v] : [k, x]))));
  return (
    <div className="space-y-2" id={id}>
      <ul className="space-y-2">
        {rows.map(([name, v], i) => (
          <li key={i} className="space-y-1.5 rounded-box border border-rule bg-paper p-2.5">
            <div className="flex items-center gap-2">
              <input aria-label={`${label} name ${i + 1}`} className={INPUT} disabled={readOnly} autoComplete="off" value={name} onChange={(e) => rename(i, e.target.value)} />
              {!readOnly && <Button tone="quiet" aria-label={`Remove ${label} ${name || i + 1}`} onClick={() => onChange(Object.fromEntries(rows.filter((_, j) => j !== i)))}><X aria-hidden className="size-4" /></Button>}
            </div>
            <ValueField id={`${id}-${i}`} field={`${id}-${i}`} label={`${label} ${name}`} stored="expression" value={v} onChange={(x) => put(i, x)} picks={[...extra, ...picks]} run={run} readOnly={readOnly} />
          </li>
        ))}
      </ul>
      {!readOnly && <Button icon={Plus} onClick={() => onChange({ ...Object.fromEntries(rows), [`name${rows.length + 1}`]: { lang: 'cel', src: '""' } })}>Add</Button>}
    </div>
  );
}

type SetEntry = { key: string; value: unknown };

// The Set value step's rows: a state key and the value kept in it; an older step's single key and value show as the first row.
export function SetsField({ id, config, max, onChange, picks, run, readOnly }: { id: string; config: Record<string, unknown>; max: number; onChange: (sets: SetEntry[]) => void; picks: PickValue[]; run: RunData | null; readOnly: boolean }) {
  const rows: SetEntry[] = Array.isArray(config.sets) ? config.sets as SetEntry[] : typeof config.key === 'string' ? [{ key: config.key, value: config.value }] : [];
  const put = (i: number, patch: Partial<SetEntry>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const unused = () => { let n = rows.length + 1; while (rows.some((r) => r.key === `value${n}`)) n++; return `value${n}`; };
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={i} role="group" aria-label={`Value ${i + 1}`} className="space-y-1.5 rounded-box border border-rule bg-paper p-2.5">
            <div className="flex items-center gap-2">
              <input aria-label={`Keep value ${i + 1} as`} data-field={i === 0 ? 'key' : undefined} className={INPUT} disabled={readOnly} autoComplete="off" value={r.key} onChange={(e) => put(i, { key: e.target.value })} />
              {!readOnly && <Button tone="quiet" aria-label={`Remove ${r.key || `value ${i + 1}`}`} disabled={rows.length <= 1} onClick={() => onChange(rows.filter((_, j) => j !== i))}><X aria-hidden className="size-4" /></Button>}
            </div>
            <ValueField id={i === 0 ? id : `${id}-${i}`} field={i === 0 ? 'value' : `value-${i}`} label={`Value ${i + 1}`} stored="expression" value={r.value} onChange={(v) => put(i, { value: v })} picks={picks} run={run} readOnly={readOnly} />
          </li>
        ))}
      </ul>
      {!readOnly && <Button icon={Plus} disabled={rows.length >= max} onClick={() => onChange([...rows, { key: unused(), value: { lang: 'cel', src: '""' } }])}>Add a value</Button>}
    </div>
  );
}

const UNITS = ['seconds', 'minutes', 'hours', 'days'];

export function DurationField({ id, value, onChange, readOnly, optional }: { id: string; value: unknown; onChange: (v: unknown) => void; readOnly: boolean; optional: boolean }) {
  const d = value && typeof value === 'object' ? value as { amount: number; unit: string } : null;
  return (
    <div className="flex items-center gap-2" id={id}>
      {optional && (
        <label className="flex items-center gap-1.5 text-note text-muted"><input type="checkbox" disabled={readOnly} checked={d !== null} onChange={(e) => onChange(e.target.checked ? { amount: 1, unit: 'days' } : undefined)} />Set a limit</label>
      )}
      {(d || !optional) && (
        <>
          <input aria-label="Amount" type="number" min={1} className={`${INPUT} w-24!`} disabled={readOnly} value={d?.amount ?? ''} onChange={(e) => onChange({ amount: Math.max(1, Number(e.target.value) || 1), unit: d?.unit ?? 'hours' })} />
          <select aria-label="Unit" className={`${SELECT} w-32!`} disabled={readOnly} value={d?.unit ?? 'hours'} onChange={(e) => onChange({ amount: d?.amount ?? 1, unit: e.target.value })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select>
        </>
      )}
    </div>
  );
}

export function KindsField({ id, value, onChange, readOnly }: { id: string; value: unknown; onChange: (v: string[]) => void; readOnly: boolean }) {
  const on = new Set(Array.isArray(value) ? value as string[] : []);
  return (
    <div id={id} role="group" aria-label="Kinds of item" className="grid gap-1.5 sm:grid-cols-2">
      {INBOX_KINDS.map((k) => (
        <label key={k} className="flex items-center gap-2 text-body">
          <input type="checkbox" className="size-4" disabled={readOnly} checked={on.has(k)} onChange={(e) => { const next = new Set(on); if (e.target.checked) next.add(k); else next.delete(k); onChange([...next]); }} />{INBOX_KIND_WORDS[k][0]}
        </label>
      ))}
    </div>
  );
}

export function ProjectSelect({ id, value, onChange, readOnly, empty = 'Choose a project' }: { id: string; value: unknown; onChange: (v: string) => void; readOnly: boolean; empty?: string }) {
  const projects = useResource<ProjectsResponse>('/api/projects').data?.projects ?? [];
  const v = typeof value === 'string' ? value : '';
  return (
    <select id={id} data-field="projectId" className={SELECT} disabled={readOnly} value={v} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      {v && !projects.some((p) => p.id === v) && <option value={v}>{v}</option>}
    </select>
  );
}

export function WorkflowSelect({ id, value, onChange, readOnly, empty = 'Choose a workflow', publishedOnly = true, except }: { id: string; value: string; onChange: (v: string) => void; readOnly: boolean; empty?: string; publishedOnly?: boolean; except?: string }): ReactNode {
  const all = useResource<WorkflowsResponse>('/api/workflows').data?.workflows ?? [];
  const list = all.filter((w) => w.id !== except && (!publishedOnly || w.publishedVersionId));
  return (
    <select id={id} data-field="workflowId" className={SELECT} disabled={readOnly} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      {value && !list.some((w) => w.id === value) && <option value={value}>{all.find((w) => w.id === value)?.name ?? value}</option>}
    </select>
  );
}
