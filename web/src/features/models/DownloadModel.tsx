import { CheckCircle2, CircleSlash, Download, ExternalLink, Loader2, Plus, X, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ModelPull, ModelPullResponse, ProvidersResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { bytes } from '../../shared/format.ts';
import { settings } from '../../shared/settings.ts';
import type { StateLook } from '../../shared/status.ts';
import { Bidi, Button, INPUT, Notice, Panel, StateText } from '../../shared/ui.tsx';

const LINK = 'inline-flex items-center gap-1 text-note font-medium text-live hover:underline';
const LOOK: Record<ModelPull['state'], StateLook> = {
  running: { label: 'Downloading', tone: 'live', icon: Loader2, spin: true },
  done: { label: 'Downloaded', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: CircleSlash },
};

// Ollama on this computer downloads a model by name, a library name or a Hugging Face repository; LM Studio uses its own downloader.
export function DownloadModel({ data, onChange }: { data: ProvidersResponse; onChange: (next?: ProvidersResponse) => void }) {
  const ollama = data.providers.filter((p) => !p.implicit && p.local && p.protocol === 'ollama');
  const preset = data.presets.find((x) => x.local && x.protocol === 'ollama');
  const studio = data.presets.find((x) => x.local && x.protocol === 'openai-compatible' && x.library);
  const [target, setTarget] = useState('');
  const [name, setName] = useState('');
  const [pull, setPull] = useState<ModelPull | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const provider = ollama.find((p) => p.id === target) ?? ollama[0];
  const path = provider && `/api/providers/${encodeURIComponent(provider.id)}/pull`;
  const running = pull?.state === 'running';
  const changed = useRef(onChange);
  changed.current = onChange;
  const last = useRef<ModelPull['state'] | undefined>(undefined);

  useEffect(() => {
    if (!path) return;
    let stop = false;
    const look = async () => {
      try {
        const next = (await api<ModelPullResponse>(path)).pull;
        if (stop) return;
        if (last.current === 'running' && next?.state === 'done') changed.current();
        last.current = next?.state;
        setPull(next);
      } catch { /* the next look tries again */ }
    };
    void look();
    const timer = setInterval(() => void look(), settings.modelPullPollMs);
    return () => { stop = true; clearInterval(timer); };
  }, [path]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true); setError(null);
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const start = () => act(async () => { const next = (await api<ModelPullResponse>(path!, { method: 'POST', body: { name } })).pull; last.current = next?.state; setPull(next); });
  const cancel = () => act(async () => { setPull((await api<ModelPullResponse>(path!, { method: 'DELETE' })).pull); });
  const addOllama = () => act(async () => { onChange(await api<ProvidersResponse>('/api/providers', { method: 'POST', body: { label: preset!.label, protocol: preset!.protocol, baseUrl: preset!.baseUrl, key: { kind: 'none' }, notes: '' } })); });
  const share = pull && pull.total ? Math.min(1, pull.completed / pull.total) : 0;

  return (
    <Panel label="Download a model" title="Download a model">
      <div className="space-y-3 p-4">
        {!provider ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-48 flex-1 text-body text-muted">Ollama on this computer can download models for ERZA. Add it first; it must be running.</p>
            {preset && <Button icon={Plus} busy={busy} onClick={() => void addOllama()}>Add {preset.label}</Button>}
          </div>
        ) : <>
          <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); void start(); }}>
            {ollama.length > 1 && (
              <label className="flex flex-col gap-1 text-label font-medium text-faint">Into
                <select className="h-9 rounded-box border border-rule-strong bg-paper px-2.5 text-body text-ink" value={provider.id} onChange={(e) => setTarget(e.target.value)}>
                  {ollama.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </label>
            )}
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-label font-medium text-faint">Model name, from Ollama's library or Hugging Face
              <input className={`${INPUT} font-mono`} value={name} onChange={(e) => setName(e.target.value)} placeholder="qwen3:8b  or  hf.co/user/repository" spellCheck={false} dir="ltr" disabled={running} />
            </label>
            <Button type="submit" icon={Download} busy={busy && !running} disabled={!name.trim() || running}>Download</Button>
          </form>
          {pull && (
            <div className="space-y-1.5 rounded-box border border-rule bg-sunk px-3 py-2.5" role="status" aria-live="polite">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-note">
                <StateText look={LOOK[pull.state]} />
                <span className="min-w-0 flex-1 truncate font-mono text-ink">{pull.name}</span>
                <span className="text-muted tabular-nums">{pull.total ? `${bytes(pull.completed)} of ${bytes(pull.total)}` : 'size not known yet'}</span>
                {running && <Button tone="quiet" icon={X} busy={busy} onClick={() => void cancel()}>Cancel</Button>}
              </div>
              {running && <div aria-hidden className="h-1 overflow-hidden rounded-full bg-rule"><div className="h-full bg-live transition-[width]" style={{ width: `${share * 100}%` }} /></div>}
              <Bidi as="p" className="text-meta text-muted">{pull.state === 'running' ? (/^pulling [0-9a-f]+$/i.test(pull.phase) ? 'Downloading its files' : pull.phase) : pull.state === 'done' ? 'It is in Ollama now and shows in the model lists here and on Agents.' : pull.error ?? 'Stopped. Parts already downloaded stay in Ollama and are reused next time.'}</Bidi>
            </div>
          )}
          {error && <Notice tone="bad" title="Not started">{error}</Notice>}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-note text-muted">
            Models are often several gigabytes; the size shows as soon as Ollama reports it. One download at a time.
            {preset?.library && <a className={LINK} href={preset.library} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />Ollama's library</a>}
          </p>
        </>}
        {studio && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule pt-3 text-note text-muted">
            LM Studio downloads its models itself, from its Discover tab.
            <a className={LINK} href={studio.library} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />How to download in LM Studio</a>
          </p>
        )}
      </div>
    </Panel>
  );
}
