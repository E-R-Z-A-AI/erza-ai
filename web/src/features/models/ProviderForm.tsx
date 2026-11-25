import { Save, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { PROVIDER_PROTOCOLS, type ProviderPreset, type ProviderProtocol, type ProvidersResponse, type ProviderView } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, INPUT, Notice, Panel, TEXTAREA } from '../../shared/ui.tsx';
import { PROTOCOL_LABEL } from './providerText.ts';

const SELECT = 'h-9 w-full rounded-box border border-rule-strong bg-paper px-2.5 text-body text-ink';
type KeyMode = 'none' | 'env' | 'stored';
interface Draft { label: string; protocol: ProviderProtocol; baseUrl: string; keyMode: KeyMode; keyEnv: string; notes: string }

const toDraft = (p: ProviderView | null): Draft => ({
  label: p?.label ?? '', protocol: p?.protocol ?? 'openai-compatible', baseUrl: p?.baseUrl ?? '', notes: p?.notes ?? '',
  keyMode: p?.key.kind ?? 'none', keyEnv: p?.key.kind === 'env' ? p.key.name : '',
});

function Input({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-label font-medium text-faint">{label}{children}
      {hint && <span className="font-normal text-faint">{hint}</span>}
    </label>
  );
}

// Adds or edits one provider; a key itself is stored separately, after the provider exists.
export function ProviderForm({ provider, presets, onSaved, onCancel }: { provider: ProviderView | null; presets: ProviderPreset[]; onSaved: (next: ProvidersResponse) => void; onCancel: () => void }) {
  const [d, setDraft] = useState<Draft>(() => toDraft(provider));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft({ ...d, [key]: value });
  const preset = (p: ProviderPreset) => setDraft({ ...d, label: p.label, protocol: p.protocol, baseUrl: p.baseUrl, keyMode: p.keyEnv ? 'env' : 'none', keyEnv: p.keyEnv });

  const save = async () => {
    setBusy(true); setError(null);
    // Leaving a stored key as it is sends no key at all, so the server keeps it.
    const key = d.keyMode === 'stored' ? undefined : d.keyMode === 'env' ? { kind: 'env', name: d.keyEnv.trim() } : { kind: 'none' };
    const body = { label: d.label, protocol: d.protocol, baseUrl: d.baseUrl, notes: d.notes, ...(key ? { key } : {}) };
    try {
      onSaved(await api<ProvidersResponse>(provider ? `/api/providers/${encodeURIComponent(provider.id)}` : '/api/providers', { method: provider ? 'PUT' : 'POST', body }));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Panel label="Model service" title={provider ? `Edit ${provider.label}` : 'Add a model service'} action={<Button tone="quiet" icon={X} onClick={onCancel}>Close</Button>}>
      <form className="space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
        {!provider && presets.length > 0 && (
          <Input label="Start from a known service (optional)" hint="Fills in the address from the service's own documentation. You choose the models later.">
            <select className={SELECT} defaultValue="" onChange={(e) => { const p = presets.find((x) => x.id === e.target.value); if (p) preset(p); }}>
              <option value="">Custom</option>
              {presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </Input>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label="Name"><input className={`bidi ${INPUT}`} dir="auto" autoFocus value={d.label} onChange={(e) => set('label', e.target.value)} required /></Input>
          <Input label="Speaks">
            <select className={SELECT} value={d.protocol} onChange={(e) => set('protocol', e.target.value as ProviderProtocol)}>
              {PROVIDER_PROTOCOLS.map((p) => <option key={p} value={p}>{PROTOCOL_LABEL[p]}</option>)}
            </select>
          </Input>
          <Input label="Base URL" hint={provider && provider.consentAt ? 'Pointing it at another host asks for your consent again.' : undefined}>
            <input className={`${INPUT} font-mono`} value={d.baseUrl} onChange={(e) => set('baseUrl', e.target.value)} placeholder={d.protocol === 'openai-compatible' ? 'https://host/v1' : 'http://localhost:port'} required spellCheck={false} />
          </Input>
          <Input label="Key">
            <select className={SELECT} value={d.keyMode} onChange={(e) => set('keyMode', e.target.value as KeyMode)}>
              <option value="none">No key (a local server)</option>
              <option value="env">Read from an environment variable</option>
              {provider?.key.kind === 'stored' && <option value="stored">Stored on this PC (keep it)</option>}
            </select>
          </Input>
          {d.keyMode === 'env' && <Input label="Environment variable" hint="The name only. ERZA reads the key from it at each call and never stores it.">
            <input className={`${INPUT} font-mono`} value={d.keyEnv} onChange={(e) => set('keyEnv', e.target.value)} placeholder="MY_PROVIDER_KEY" required spellCheck={false} />
          </Input>}
          <Input label="Notes (optional)">
            <textarea className={TEXTAREA} dir="auto" rows={2} value={d.notes} onChange={(e) => set('notes', e.target.value)} />
          </Input>
        </div>
        <Button type="submit" tone="primary" icon={Save} busy={busy}>{provider ? 'Save model service' : 'Add model service'}</Button>
      </form>
    </Panel>
  );
}
