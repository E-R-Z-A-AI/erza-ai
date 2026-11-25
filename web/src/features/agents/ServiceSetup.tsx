import { ExternalLink, Plus, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { AgentProbeResponse, AgentProfileResponse, AgentRuntimeInfo, ProviderPreset, ProvidersResponse, ProviderView } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, INPUT, Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { WORDS } from '../../shared/words.ts';
import { ModelPicker } from '../models/index.ts';
import { createProfile } from './createAgent.ts';
import { Field, NameField, SaveRow } from './SetupParts.tsx';
import { ToolTest } from './ToolTest.tsx';

const SELECT = 'h-9 w-full max-w-md rounded-box border border-rule-strong bg-paper px-2.5 text-body text-ink';
const LINK = 'inline-flex items-center gap-1 text-note font-medium text-live hover:underline';

// A model from an online service: the service (one already added, or a known one), its key by variable name, your
// consent for its host, then a model from its list. Each step appears once the one before it is done.
export function ServiceSetup({ runtime, onCreated }: { runtime: AgentRuntimeInfo; onCreated: (r: AgentProfileResponse, probe: AgentProbeResponse | null) => void }) {
  const { data, error, replace } = useResource<ProvidersResponse>('/api/providers');
  const protocols = runtime.endpoint?.protocols ?? [];
  const [choice, setChoice] = useState('');
  const [keyEnv, setKeyEnv] = useState('');
  const [model, setModel] = useState('');
  const [label, setLabel] = useState('');
  const [probe, setProbe] = useState<AgentProbeResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  if (!data) return error ? <Notice tone="bad" title="Services did not load">{error}</Notice> : <p role="status" className="text-body text-muted">Loading services…</p>;

  const added = data.providers.filter((p) => !p.implicit && !p.local && protocols.includes(p.protocol));
  const known = data.presets.filter((x) => !x.local && protocols.includes(x.protocol) && !added.some((p) => p.baseUrl === x.baseUrl));
  const provider: ProviderView | undefined = added.find((p) => p.id === choice);
  const preset: ProviderPreset | undefined = known.find((x) => `preset:${x.id}` === choice);
  const docsOf = (p: ProviderView) => data.presets.find((x) => x.baseUrl === p.baseUrl);

  const run = async (step: string, work: () => Promise<void>) => {
    setBusy(step); setFailure(null);
    try { await work(); } catch (e) { setFailure((e as Error).message); } finally { setBusy(null); }
  };
  const pickService = (value: string) => {
    setChoice(value); setModel(''); setProbe(null); setFailure(null);
    setKeyEnv(known.find((x) => `preset:${x.id}` === value)?.keyEnv ?? '');
  };
  const addPreset = () => run('add', async () => {
    const next = await api<ProvidersResponse>('/api/providers', { method: 'POST', body: { label: preset!.label, protocol: preset!.protocol, baseUrl: preset!.baseUrl, key: keyEnv.trim() ? { kind: 'env', name: keyEnv.trim() } : { kind: 'none' }, notes: '' } });
    replace(next);
    setChoice(next.providers.find((p) => !p.implicit && p.baseUrl === preset!.baseUrl)?.id ?? '');
  });
  const consent = () => run('consent', async () => { replace(await api<ProvidersResponse>(`/api/providers/${encodeURIComponent(provider!.id)}/consent`, { method: 'POST' })); });
  const save = () => run('save', async () => { onCreated(await createProfile({ label, runtime: runtime.id, model: model.trim(), providerId: provider!.id }), probe); });

  const keyBlocked = provider && (provider.key.kind === 'stored' || provider.keyState === 'env-missing');
  const ready = provider && !keyBlocked && (provider.local || provider.consentAt);
  const keyPage = (preset ?? (provider && docsOf(provider)))?.keyPage;
  return (
    <div className="space-y-4">
      <Field label="Service">
        <select className={SELECT} value={choice} onChange={(e) => pickService(e.target.value)}>
          <option value="">Choose a service</option>
          {added.length > 0 && <optgroup label="Already added">{added.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>}
          {known.length > 0 && <optgroup label="Known services">{known.map((x) => <option key={x.id} value={`preset:${x.id}`}>{x.label}</option>)}</optgroup>}
        </select>
      </Field>

      {preset && (
        <div className="space-y-3 rounded-box border border-rule p-3">
          <Field label="Environment variable that holds its key" hint={<>An agent reads its key from the environment ERZA starts with; ERZA only records the name. {keyPage && <a className={LINK} href={keyPage} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />Get a key</a>}</>}>
            <input className={`${INPUT} max-w-md font-mono`} value={keyEnv} onChange={(e) => setKeyEnv(e.target.value)} spellCheck={false} />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Button tone="primary" icon={Plus} busy={busy === 'add'} disabled={!keyEnv.trim()} onClick={() => void addPreset()}>Add {preset.label}</Button>
            {preset.docs && <a className={LINK} href={preset.docs} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />Its documentation</a>}
          </div>
        </div>
      )}

      {provider && provider.key.kind === 'stored' && (
        <Notice tone="warn" title={`${provider.label} keeps its key stored on this PC`}>An agent can only read a key from an environment variable. Edit the model service on the Models screen and name the variable instead.</Notice>
      )}
      {provider && provider.keyState === 'env-missing' && provider.key.kind === 'env' && (
        <Notice tone="warn" title={`${provider.key.name} is not set`}>
          Put your key in the environment variable {provider.key.name} (for example in the .env file next to ERZA), then restart ERZA and come back. ERZA never shows or saves the key itself.
          {keyPage && <> <a className={LINK} href={keyPage} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />Get a key</a></>}
        </Notice>
      )}
      {provider && !keyBlocked && !provider.local && !provider.consentAt && (
        <Notice tone="warn" title={`Nothing is sent to ${provider.host} until you agree`} action={<Button icon={ShieldCheck} busy={busy === 'consent'} onClick={() => void consent()}>{WORDS.giveConsent}</Button>}>
          An agent on {provider.label} sends it your prompts, the files the agent reads, and your project's code, with your key.
        </Notice>
      )}

      {ready && (
        <div className="space-y-4 border-t border-rule pt-4">
          <div className="max-w-md"><ModelPicker providerId={provider.id} value={model} onChange={(v) => { setModel(v); setProbe(null); if (!label || label.endsWith(` on ${provider.label}`)) setLabel(v ? `${v.split('/').pop()} on ${provider.label}` : ''); }} placeholder="Type to search its models" /></div>
          <NameField value={label} onChange={setLabel} />
          <ToolTest body={model.trim() ? { providerId: provider.id, model: model.trim() } : null} result={probe} onResult={setProbe}
            note={`Asks the model once to call a harmless tool; ${provider.host} may count it as one small request.`} />
          <SaveRow busy={busy === 'save'} disabled={!label.trim() || !model.trim()} onSave={() => void save()} note={`Runs Codex with this model. Your prompts and code go to ${provider.host}.`} />
        </div>
      )}
      {failure && <Notice tone="bad" title="That did not work">{failure}</Notice>}
    </div>
  );
}
