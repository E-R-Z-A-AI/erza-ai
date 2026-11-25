import { useId } from 'react';
import type { ProviderModelsResponse, ProviderProtocol, ProviderView } from '../../../../contracts/api.ts';
import { INPUT } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { PROTOCOL_LABEL } from './providerText.ts';
import { plural } from '../../shared/format.ts';

const SELECT = 'h-9 w-full rounded-box border border-rule-strong bg-paper px-2.5 text-body text-ink';

// Registry providers only; an empty value keeps the address typed where it is used.
export function ProviderSelect({ providers, value, onChange, protocols, none, label = 'Provider' }: {
  providers: ProviderView[]; value: string; onChange: (id: string) => void; protocols: readonly ProviderProtocol[]; none: string; label?: string;
}) {
  const usable = providers.filter((p) => !p.implicit && protocols.includes(p.protocol));
  return (
    <label className="flex flex-col gap-1 text-label font-medium text-faint">{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={SELECT}>
        <option value="">{none}</option>
        {usable.map((p) => <option key={p.id} value={p.id}>{p.label} · {PROTOCOL_LABEL[p.protocol]}</option>)}
        {value && !usable.some((p) => p.id === value) && <option value={value}>Removed provider</option>}
      </select>
      {!usable.length && <span className="font-normal text-muted">None of your providers speaks {protocols.map((p) => PROTOCOL_LABEL[p]).join(' or ')}. Add one under Providers, or type its address below.</span>}
    </label>
  );
}

// The models the provider listed, as suggestions; any id can still be typed.
export function ModelPicker({ providerId, value, onChange, label = 'Model', placeholder = 'Model id from your provider' }: {
  providerId: string; value: string; onChange: (v: string) => void; label?: string; placeholder?: string;
}) {
  const list = useId();
  const { data, error } = useResource<ProviderModelsResponse>(providerId ? `/api/providers/${encodeURIComponent(providerId)}/models` : null);
  const hint = error ?? data?.problem ?? (data ? (data.models.length ? `${plural(data.models.length, 'model')} listed by the provider; you can also type one.` : 'The provider listed no models; type the id.') : 'Asking the provider for its models…');
  return (
    <label className="flex flex-col gap-1 text-label font-medium text-faint">{label}
      <input value={value} onChange={(e) => onChange(e.target.value)} list={list} placeholder={placeholder} spellCheck={false} className={`${INPUT} font-mono`} />
      <datalist id={list}>{data?.models.map((m) => <option key={m} value={m} />)}</datalist>
      <span className="font-normal text-faint">{hint}</span>
    </label>
  );
}
