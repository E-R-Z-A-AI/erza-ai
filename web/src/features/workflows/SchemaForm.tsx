import { Plus, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { JsonSchema, WorkflowToolsResponse } from '../../../../contracts/workflows.ts';
import { Button, Details, INPUT, TEXTAREA } from '../../shared/ui.tsx';
import { profileName } from '../../shared/words.ts';
import { ValueField } from './details/ValueField.tsx';
import type { PickValue, RunData } from './details/valuePicker.ts';
import { RecordField } from './RecordField.tsx';
import { override } from './details/dynamic/overrides.tsx';
import { firstFields, helpFor, labelFor, optionLabel, shownField, templated } from './details/dynamic/wording.ts';
import { TemplateField } from './details/TemplateField.tsx';
import { isPlaceholder } from './templates/placeholders.ts';
import { FallbackProfiles } from './details/FallbackProfiles.tsx';

const SELECT = 'h-9 w-full rounded-box border border-field bg-paper px-2.5 text-body text-ink';
export interface Choice { value: string; label: string; disabled?: boolean; group?: string }
export interface FormContext { picks: PickValue[]; run: RunData | null; personas: Choice[] | null; profiles: Choice[] | null; tools: WorkflowToolsResponse | null; readOnly: boolean; connectApp?: (service: string) => void }

const RESULT = new Set(['output', 'key']);

const itemsOf = (s: JsonSchema) => (s.items ?? {}) as JsonSchema;
// Anything this form has no plain control for (lists of objects, unions, nested objects) is edited as JSON, so a new step type never needs a new control.
const needsJson = (s: JsonSchema, k: string): boolean => {
  if (Array.isArray(s.enum) || k === 'connection' || k === 'personaId' || k === 'profileId') return false;
  if (s.type === 'array') return !(itemsOf(s).type === 'string' || (k === 'tools' && 'connectionId' in ((itemsOf(s).properties ?? {}) as object)));
  if (s.type === 'object') return !s.additionalProperties;
  return Array.isArray(s.anyOf) || Array.isArray(s.oneOf);
};

function JsonField({ id, field, value, onChange, readOnly }: { id: string; field: string; value: unknown; onChange: (v: unknown) => void; readOnly: boolean }) {
  const [text, setText] = useState(value === undefined ? '' : JSON.stringify(value, null, 2));
  const [bad, setBad] = useState(false);
  const edit = (t: string) => {
    setText(t);
    if (t.trim() === '') { setBad(false); onChange(undefined); return; }
    try { onChange(JSON.parse(t)); setBad(false); } catch { setBad(true); }
  };
  return (
    <div className="space-y-1">
      <textarea id={id} data-field={field} rows={6} dir="ltr" spellCheck={false} disabled={readOnly} value={text} onChange={(e) => edit(e.target.value)} className={`${TEXTAREA} font-mono text-note`} />
      {bad && <p className="text-note font-medium text-bad">This is not valid JSON yet, so the last good value is kept.</p>}
    </div>
  );
}

const isExpression = (s: JsonSchema) => s.type === 'object' && !!s.properties && 'src' in (s.properties as object);

function Row({ id, type, name, children, note, issues }: { id: string; type: string; name: string; children: ReactNode; note?: string; issues: string[] }) {
  const help = helpFor(name, type);
  return (
    <div className="group space-y-1">
      <label htmlFor={id} className="block text-label font-medium text-faint">{labelFor(type, name)}</label>
      {children}
      {note && <p className="text-note font-medium text-warn">{note}</p>}
      {issues.map((m, n) => <p key={n} className="text-note font-medium text-bad">{m}</p>)}
      {help && <p id={`${id}-help`} className="hidden text-note text-muted group-focus-within:block">{help}</p>}
    </div>
  );
}

// One control per field of a node's own schema: the registry decides what a node asks, never this file.
export function SchemaForm({ schema, value, onChange, ctx, nodeId, type, issues = {} }: { schema: JsonSchema; value: Record<string, unknown>; onChange: (next: Record<string, unknown>) => void; ctx: FormContext; nodeId: string; type: string; issues?: Record<string, string[]> }) {
  const props = (schema.properties ?? {}) as Record<string, JsonSchema>;
  const required = new Set((schema.required ?? []) as string[]);
  const set = (k: string, v: unknown) => {
    const next = { ...value };
    if (v === '' || v === undefined) { if (required.has(k) && v === '') next[k] = v; else delete next[k]; } else next[k] = v;
    onChange(next);
  };
  const render = ([k, s]: [string, JsonSchema]) => {
    const id = `wf-${nodeId}-${k}`;
    const v = value[k];
    const common = { id, 'data-field': k, disabled: ctx.readOnly, 'aria-describedby': helpFor(k, type) ? `${id}-help` : undefined };
    let control: ReactNode;
    let note: string | undefined;
    const either = Array.isArray(s.anyOf) && (s.anyOf as JsonSchema[]).some(isExpression);
    const custom = override({ id, k, type, schema: s, value: v, set: (x) => set(k, x), ctx, config: value, patch: (p) => onChange({ ...value, ...p }) });
    if (custom !== null) {
      control = custom;
    } else if (either || isExpression(s)) {
      control = <ValueField key={nodeId} id={id} field={k} label={labelFor(type, k)} stored={either ? 'either' : 'expression'} value={v} onChange={(x) => set(k, x)} picks={ctx.picks} run={ctx.run} readOnly={ctx.readOnly} />;
    } else if (s.type === 'object' && s.additionalProperties) {
      control = <RecordField id={id} label={labelFor(type, k)} value={(v ?? {}) as never} readOnly={ctx.readOnly} onChange={(next) => set(k, next)} />;
    } else if (k === 'connection' && ctx.tools) {
      control = (
        <select {...common} className={SELECT} value={typeof v === 'string' ? v : ''} onChange={(e) => set(k, e.target.value)}>
          <option value="">Choose a connection</option>
          {ctx.tools.connections.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.source}</option>)}
          {typeof v === 'string' && v !== '' && !ctx.tools.connections.some((c) => c.id === v) && <option value={v}>A connection that no longer exists</option>}
        </select>
      );
    } else if (k === 'tool' && ctx.tools) {
      const listed = ctx.tools.connections.find((c) => c.id === value.connection)?.tools ?? [];
      control = (
        <>
          <input {...common} list={`${id}-list`} className={INPUT} autoComplete="off" value={typeof v === 'string' ? v : ''} onChange={(e) => set(k, e.target.value)} />
          <datalist id={`${id}-list`}>{listed.map((t) => <option key={t.name} value={t.name}>{t.description}</option>)}</datalist>
        </>
      );
    } else if (Array.isArray(s.enum)) {
      control = (
        <select {...common} className={SELECT} value={typeof v === 'string' ? v : ''} onChange={(e) => set(k, e.target.value)}>
          {!required.has(k) && <option value="">Not set</option>}
          {(s.enum as string[]).map((o) => <option key={o} value={o}>{optionLabel(type, k, o)}</option>)}
        </select>
      );
    } else if (k === 'fallbackProfileIds') {
      control = <FallbackProfiles id={id} value={Array.isArray(v) ? (v as string[]) : undefined} profiles={ctx.profiles} readOnly={ctx.readOnly} onChange={(x) => set(k, x)} />;
    } else if (needsJson(s, k)) {
      control = <JsonField key={nodeId} id={id} field={k} value={v} readOnly={ctx.readOnly} onChange={(x) => set(k, x)} />;
    } else if (k === 'tools' && ctx.tools) {
      const list = Array.isArray(v) ? (v as { connectionId: string; tool: string }[]) : [];
      const replace = (i: number, part: Partial<{ connectionId: string; tool: string }>) => set(k, list.map((x, j) => (j === i ? { ...x, ...part } : x)));
      control = (
        <div className="space-y-2" id={id}>
          {list.map((item, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select aria-label={`Connection ${i + 1}`} data-field={i === 0 ? k : undefined} className={`${SELECT} w-40`} disabled={ctx.readOnly} value={item.connectionId} onChange={(e) => replace(i, { connectionId: e.target.value })}>
                <option value="">Choose a connection</option>
                {ctx.tools!.connections.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.source}</option>)}
              </select>
              <input aria-label={`Tool ${i + 1}`} list={`${id}-${i}-list`} className={`${INPUT} min-w-0 flex-1`} autoComplete="off" disabled={ctx.readOnly} value={item.tool} onChange={(e) => replace(i, { tool: e.target.value })} />
              <datalist id={`${id}-${i}-list`}>{(ctx.tools!.connections.find((c) => c.id === item.connectionId)?.tools ?? []).map((t) => <option key={t.name} value={t.name}>{t.description}</option>)}</datalist>
              {!ctx.readOnly && <Button tone="quiet" aria-label={`Remove tool ${i + 1}`} disabled={list.length <= Number(s.minItems ?? 0)} onClick={() => set(k, list.filter((_, j) => j !== i))}><X aria-hidden className="size-4" /></Button>}
            </div>
          ))}
          {!ctx.readOnly && <Button icon={Plus} onClick={() => set(k, [...list, { connectionId: '', tool: '' }])}>Add</Button>}
        </div>
      );
    } else if (s.type === 'array') {
      const list = Array.isArray(v) ? (v as string[]) : [];
      control = (
        <div className="space-y-2" id={id}>
          {list.map((item, i) => (
            <div key={i} className="flex gap-2">
              <input aria-label={`${labelFor(type, k)} ${i + 1}`} data-field={i === 0 ? k : undefined} className={INPUT} disabled={ctx.readOnly} value={item} onChange={(e) => set(k, list.map((x, j) => (j === i ? e.target.value : x)))} />
              {!ctx.readOnly && <Button tone="quiet" aria-label={`Remove ${labelFor(type, k)} ${i + 1}`} disabled={list.length <= Number(s.minItems ?? 0)} onClick={() => set(k, list.filter((_, j) => j !== i))}><X aria-hidden className="size-4" /></Button>}
            </div>
          ))}
          {!ctx.readOnly && <Button icon={Plus} onClick={() => set(k, [...list, `${k.replace(/s$/, '')}${list.length + 1}`])}>Add</Button>}
        </div>
      );
    } else if (s.type === 'integer' || s.type === 'number') {
      control = <input {...common} type="number" className={INPUT} min={s.minimum as number | undefined} max={s.maximum as number | undefined} value={typeof v === 'number' ? v : ''} onChange={(e) => set(k, e.target.value === '' ? undefined : Number(e.target.value))} />;
    } else if (s.type === 'boolean') {
      control = <input {...common} type="checkbox" className="size-4" checked={v === true} onChange={(e) => set(k, e.target.checked)} />;
    } else if (k === 'personaId' || k === 'profileId') {
      const options = k === 'personaId' ? ctx.personas : ctx.profiles;
      const open = isPlaceholder(v);
      control = (
        <select {...common} className={SELECT} value={typeof v === 'string' && !open ? v : ''} onChange={(e) => set(k, e.target.value)} disabled={ctx.readOnly || !options}>
          <option value="">{options ? (k === 'personaId' ? 'Choose a persona' : 'Choose a model') : 'Loading…'}</option>
          {[...new Set(options?.map((o) => o.group))].map((g) => {
            const rows = options?.filter((o) => o.group === g).map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>);
            return g ? <optgroup key={g} label={g}>{rows}</optgroup> : rows;
          })}
          {typeof v === 'string' && v && !open && !options?.some((o) => o.value === v) && <option value={v}>{k === 'profileId' ? profileName(v) : v}</option>}
        </select>
      );
      if (k === 'personaId') control = <>{control}<a href="#/personas" className="mt-1 inline-flex min-h-[44px] items-center text-note underline">Manage where personas work</a></>;
      note = open ? 'Choose a model to use this step.' : undefined;
    } else if (templated(k, s) && s.type === 'string') {
      const long = (typeof s.maxLength === 'number' && s.maxLength >= 500) || k === 'prompt' || k === 'message';
      control = <TemplateField id={id} field={k} label={labelFor(type, k)} multiline={long} value={typeof v === 'string' ? v : ''} onChange={(x) => set(k, x)} picks={ctx.picks} run={ctx.run} readOnly={ctx.readOnly} />;
    } else {
      control = <input {...common} className={INPUT} dir="auto" value={typeof v === 'string' ? v : ''} onChange={(e) => set(k, e.target.value)} autoComplete="off" />;
    }
    return <Row key={k} id={id} type={type} name={k} note={note} issues={issues[k] ?? []}>{control}</Row>;
  };
  const first = firstFields(type);
  const rank = (k: string) => (first.includes(k) ? first.indexOf(k) : first.length);
  const entries = Object.entries(props).filter(([k]) => shownField(type, k, value)).sort(([a], [b]) => rank(a) - rank(b));
  const result = entries.filter(([k]) => RESULT.has(k));
  const main = entries.filter(([k]) => (required.has(k) || first.includes(k)) && !RESULT.has(k));
  const more = entries.filter(([k]) => !required.has(k) && !first.includes(k) && !RESULT.has(k));
  return (
    <div className="space-y-4">
      {main.map(render)}
      {result.length > 0 && <div className="space-y-4 border-t border-rule pt-4">{result.map(render)}</div>}
      {more.length > 0 && <Details label="More" open={more.some(([k]) => value[k] !== undefined)}>{more.map(render)}</Details>}
    </div>
  );
}
