import type { ReactNode } from 'react';
import type { WorkflowPreset } from '../../../../../../contracts/workflows.ts';
import { BrandMark } from '../../../../shared/BrandMark.tsx';
import { ValueField } from '../ValueField.tsx';
import type { OverrideProps } from './overrides.tsx';

const SELECT = 'h-9 w-full rounded-box border border-field bg-paper px-2.5 text-body text-ink';
const PICK = { 'service.action': 'action', 'trigger.service': 'trigger' } as const;
type ServiceType = keyof typeof PICK;
const isServiceType = (t: string): t is ServiceType => t in PICK;

// The service steps are built from what the service declares: its actions or triggers, its connected accounts and its inputs.
export function serviceField(p: OverrideProps): ReactNode | null {
  if (!isServiceType(p.type) || !p.ctx.tools) return null;
  const { tools, readOnly } = p.ctx;
  const service = String(p.config.service ?? '');
  const pickKey = PICK[p.type];
  const presets = tools.presets.filter((x) => x.type === p.type && x.connect?.service === service);
  const name = presets[0]?.service ?? (service || 'this service');
  const idOf = (x: WorkflowPreset) => String(x.config[pickKey] ?? '');

  if (p.k === 'service') return <p id={p.id} data-field="service" className="flex h-9 items-center gap-2 text-body font-semibold text-ink"><BrandMark brand={presets[0]?.brand} name={name} />{name}</p>;

  if (p.k === pickKey) {
    const current = String(p.value ?? '');
    const change = (to: string) => {
      const next = presets.find((x) => idOf(x) === to);
      const kept = (p.config.input ?? {}) as Record<string, unknown>;
      const fresh = (next?.config.input ?? {}) as Record<string, unknown>;
      p.patch(p.type === 'service.action' ? { [pickKey]: to, input: { ...fresh, ...Object.fromEntries(Object.entries(kept).filter(([k]) => k in fresh)) } } : { [pickKey]: to });
    };
    return (
      <select id={p.id} data-field={p.k} className={SELECT} disabled={readOnly} value={current} onChange={(e) => change(e.target.value)}>
        {!presets.some((x) => idOf(x) === current) && <option value={current}>{current ? `${current} (not offered by ${name})` : 'Choose one'}</option>}
        {presets.map((x) => <option key={x.id} value={idOf(x)}>{x.title}</option>)}
      </select>
    );
  }

  if (p.k === 'connection') {
    const accounts = tools.services.filter((a) => a.service === service);
    const current = String(p.value ?? '');
    const known = accounts.some((a) => a.id === current);
    return (
      <div className="space-y-1.5">
        {accounts.length > 0 ? (
          <select id={p.id} data-field="connection" className={SELECT} disabled={readOnly} value={known ? current : ''} onChange={(e) => p.set(e.target.value)}>
            <option value="">Choose a {name} account</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        ) : <p id={p.id} data-field="connection" className="text-body text-muted">No {name} account is connected yet.</p>}
        {!readOnly && p.ctx.connectApp && (
          <button type="button" onClick={() => p.ctx.connectApp!(service)} className="text-note font-medium text-accent underline underline-offset-2">
            {accounts.length ? `Connect another ${name} account` : `Connect ${name}`}
          </button>
        )}
      </div>
    );
  }

  if (p.k === 'input' && p.type === 'service.action') {
    const declared = presets.find((x) => idOf(x) === String(p.config.action ?? ''))?.inputs ?? [];
    const value = (p.value ?? {}) as Record<string, unknown>;
    const keys = [...declared.map((d) => d.key), ...Object.keys(value).filter((k) => !declared.some((d) => d.key === k))];
    if (!keys.length) return <p id={p.id} className="text-body text-muted">This action needs nothing more.</p>;
    const put = (key: string, required: boolean, x: unknown) => {
      const next = { ...value };
      if ((x === '' || x === undefined) && !required) delete next[key]; else next[key] = x ?? '';
      p.set(next);
    };
    return (
      <div id={p.id} data-field="input" className="space-y-3">
        {keys.map((key) => {
          const d = declared.find((x) => x.key === key);
          const fid = `${p.id}-${key}`;
          return (
            <div key={key} className="space-y-1">
              <label htmlFor={fid} className="block text-label text-muted">{d?.label ?? key}{d?.required ? <span className="text-bad"> *</span> : <span className="text-faint"> (optional)</span>}</label>
              <ValueField id={fid} field={key} label={d?.label ?? key} stored="either" value={value[key]} onChange={(x) => put(key, d?.required ?? false, x)} picks={p.ctx.picks} run={p.ctx.run} readOnly={readOnly} />
              {d?.hint && <p className="text-note text-faint">{d.hint}</p>}
            </div>
          );
        })}
      </div>
    );
  }
  return null;
}
