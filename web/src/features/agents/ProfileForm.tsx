import { Save, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { AGENT_RUNTIMES, type AgentProfileDefinition, type AgentProfileResponse, type AgentRuntime, type AgentRuntimeInfo, type ProvidersResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, INPUT, Notice, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { ModelPicker, ProviderSelect } from '../models/index.ts';

type Draft = Omit<AgentProfileDefinition, 'id' | 'model' | 'args' | 'envNames'> & { model: string; args: string; envNames: string };

const SELECT = 'h-9 w-full rounded-box border border-rule-strong bg-paper px-2.5 text-body text-ink';
const words = (v: string) => v.split(/\s+/).filter(Boolean);

// The runtime choices and their rules come from the bridge, so this form names no runtime itself.
const toDraft = (d: AgentProfileDefinition | null, runtimes: AgentRuntimeInfo[]): Draft => ({
  label: d?.label ?? '', runtime: d?.runtime ?? (runtimes.find((r) => r.endpoint?.modelRequired) ?? runtimes[0])?.id ?? AGENT_RUNTIMES[0],
  model: d?.model ?? '', description: d?.description ?? '', providerId: d?.providerId ?? '',
  baseUrl: d?.baseUrl ?? '', keyEnv: d?.keyEnv ?? '', command: d?.command ?? '', args: d?.args.join(' ') ?? '', envNames: d?.envNames.join(' ') ?? '',
});

function Input({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-label font-medium text-faint">{label}{children}
      {hint && <span className="font-normal text-faint">{hint}</span>}
    </label>
  );
}

// A profile of the person's own; the server checks every field again.
export function ProfileForm({ definition, runtimes, onSaved, onCancel }: { definition: AgentProfileDefinition | null; runtimes: AgentRuntimeInfo[]; onSaved: () => void; onCancel: () => void }) {
  const [d, setDraft] = useState<Draft>(() => toDraft(definition, runtimes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft({ ...d, [key]: value });
  const endpoint = runtimes.find((r) => r.id === d.runtime)?.endpoint ?? null;
  const providers = useResource<ProvidersResponse>(endpoint ? '/api/providers' : null).data?.providers ?? [];
  const own = endpoint && !d.providerId ? endpoint : null;

  const save = async () => {
    setBusy(true); setError(null);
    // shortcut: arguments split on spaces, so one argument cannot contain a space; add quoting if an agent needs it.
    const body = { ...d, model: d.model.trim() || null, args: words(d.args), envNames: words(d.envNames) };
    try {
      await api<AgentProfileResponse>(definition ? `/api/agents/profiles/${encodeURIComponent(definition.id)}` : '/api/agents/profiles', { method: definition ? 'PUT' : 'POST', body });
      onSaved();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Panel label="Agent" title={definition ? `Edit ${definition.label}` : 'New agent'} action={<Button tone="quiet" icon={X} onClick={onCancel}>Close</Button>}>
      <form className="space-y-4 p-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input label="Name"><input className={`bidi ${INPUT}`} dir="auto" value={d.label} onChange={(e) => set('label', e.target.value)} required /></Input>
          <Input label="Base agent">
            <select className={SELECT} value={d.runtime} onChange={(e) => set('runtime', e.target.value as AgentRuntime)}>
              {runtimes.filter((r) => r.endpoint || r.id === 'acp').map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </Input>
          <Input label="Description"><input className={`bidi ${INPUT}`} dir="auto" value={d.description} onChange={(e) => set('description', e.target.value)} /></Input>
          {endpoint && <ProviderSelect providers={providers} value={d.providerId} onChange={(v) => set('providerId', v)} protocols={endpoint.protocols} none="None: the agent's own service, or an endpoint typed here" />}
          {endpoint && d.providerId && <ModelPicker providerId={d.providerId} value={d.model} onChange={(v) => set('model', v)} placeholder={endpoint.modelRequired ? 'Required: the model id' : 'Empty for the default'} />}
          {own && <Input label="Model" hint={own.modelRequired && d.baseUrl ? own.modelHint : "Leave empty for the agent's default."}>
            <input className={`${INPUT} font-mono`} value={d.model} onChange={(e) => set('model', e.target.value)} />
          </Input>}
          {own && <Input label="Own endpoint (optional)" hint={own.hint}>
            <input className={`${INPUT} font-mono`} value={d.baseUrl} onChange={(e) => set('baseUrl', e.target.value)} placeholder="http://127.0.0.1:port/v1" />
          </Input>}
          {own && d.baseUrl && <Input label="Key environment variable" hint={own.keyHint}>
            <input className={`${INPUT} font-mono`} value={d.keyEnv} onChange={(e) => set('keyEnv', e.target.value)} placeholder="MY_GATEWAY_KEY" />
          </Input>}
          {!endpoint && <Input label="Command" hint="A program on PATH or a full path; it is started without a shell.">
            <input className={`${INPUT} font-mono`} value={d.command} onChange={(e) => set('command', e.target.value)} placeholder="gemini" required />
          </Input>}
          {!endpoint && <Input label="Arguments" hint="Separated by spaces.">
            <input className={`${INPUT} font-mono`} value={d.args} onChange={(e) => set('args', e.target.value)} placeholder="--acp" />
          </Input>}
          <Input label="Environment variables it needs" hint="Names only, separated by spaces; values stay in your environment.">
            <input className={`${INPUT} font-mono`} value={d.envNames} onChange={(e) => set('envNames', e.target.value)} placeholder="GEMINI_API_KEY" />
          </Input>
        </div>
        <Button type="submit" tone="primary" icon={Save} busy={busy}>Save agent</Button>
      </form>
    </Panel>
  );
}
