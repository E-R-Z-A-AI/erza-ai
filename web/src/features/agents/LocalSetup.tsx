import { CircleDashed, ExternalLink, HardDrive, RefreshCw, Wrench } from 'lucide-react';
import { useState } from 'react';
import type { AgentProbeResponse, AgentProfileResponse, AgentRuntimeInfo, LocalModel, LocalServer, LocalServersResponse } from '../../../../contracts/api.ts';
import { CopyButton } from '../../shared/CopyButton.tsx';
import { bytes, plural } from '../../shared/format.ts';
import { Bidi, Button, Notice, StateText, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { createProfile, ensureProvider } from './createAgent.ts';
import { NameField, SaveRow } from './SetupParts.tsx';
import { ToolTest } from './ToolTest.tsx';

const LINK = 'inline-flex items-center gap-1 text-note font-medium text-live hover:underline';
const toolsText = (m: LocalModel) => (m.tools === null ? 'tool use not reported' : m.tools ? 'says it can use tools' : 'says it cannot use tools');

function Stopped({ server }: { server: LocalServer }) {
  const preset = server.preset;
  return (
    <div className="space-y-2 px-3 pb-3 text-body text-muted">
      <p>{preset?.start ? 'Not running. Start it, then look again:' : 'Nothing answers at its address. Start it, then look again.'}</p>
      {preset?.start && (
        <div className="flex items-center gap-1 rounded-box border border-rule bg-sunk ps-3">
          <code className="min-w-0 flex-1 truncate font-mono text-note text-ink">{preset.start}</code><CopyButton text={preset.start} label={`Copy ${preset.start}`} />
        </div>
      )}
      {preset?.install && <a className={LINK} href={preset.install} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />Not installed? Get it here</a>}
    </div>
  );
}

// A model on this computer as an agent: the servers found, their models, one picked and named.
export function LocalSetup({ runtime, onCreated, onModels }: { runtime: AgentRuntimeInfo; onCreated: (r: AgentProfileResponse, probe: AgentProbeResponse | null) => void; onModels: () => void }) {
  const { data, error, reload } = useResource<LocalServersResponse>(`/api/providers/local?protocols=${runtime.endpoint?.protocols.join(',') ?? ''}`);
  const [pick, setPick] = useState<{ server: LocalServer; model: LocalModel } | null>(null);
  const [label, setLabel] = useState('');
  const [probe, setProbe] = useState<AgentProbeResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const choose = (server: LocalServer, model: LocalModel) => { setPick({ server, model }); setLabel(`${model.id.split('/').pop()} on this computer`); setProbe(null); };

  const save = async () => {
    if (!pick) return;
    setBusy(true); setFailure(null);
    try {
      const { server, model } = pick;
      const providerId = server.providerId ?? (await ensureProvider({ label: server.label, protocol: server.protocol, baseUrl: server.baseUrl, key: { kind: 'none' } })).id;
      onCreated(await createProfile({ label, runtime: runtime.id, model: model.id, providerId }), probe);
    } catch (e) { setFailure((e as Error).message); } finally { setBusy(false); }
  };

  const servers = data?.servers ?? [];
  const running = servers.filter((s) => s.running);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-body text-muted">{!data ? 'Looking for Ollama and LM Studio on this computer…' : running.length ? `Found ${plural(running.length, 'model server')} running here. Pick a model.` : 'No model server is running on this computer yet.'}</p>
        <Button tone="quiet" icon={RefreshCw} onClick={() => void reload()}>Look again</Button>
      </div>
      {error && <Notice tone="bad" title="Could not look">{error}</Notice>}
      {servers.map((s) => {
        const chat = s.models.filter((m) => m.chat);
        const hidden = s.models.length - chat.length;
        return (
          <section key={s.baseUrl} aria-label={s.label} className="overflow-hidden rounded-box border border-rule">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
              <HardDrive aria-hidden className="size-4 text-faint" />
              <Bidi className="text-item font-semibold text-ink">{s.label}</Bidi>
              <span className="font-mono text-meta text-faint">{s.baseUrl}</span>
              <span className="ms-auto text-meta">{s.running
                ? <StateText look={{ label: `Running · ${plural(chat.length, 'model')}`, tone: 'ok', icon: HardDrive }} />
                : <StateText look={{ label: 'Not running', tone: 'neutral', icon: CircleDashed }} />}</span>
            </div>
            {!s.running && <Stopped server={s} />}
            {s.running && s.problem && <p className="px-3 pb-3 text-note text-muted">{s.problem}</p>}
            {s.running && !chat.length && !s.problem && (
              <div className="flex flex-wrap items-center gap-2 px-3 pb-3 text-body text-muted">
                No model to chat with yet.
                {s.protocol === 'ollama' ? <Button tone="quiet" icon={Wrench} onClick={onModels}>Download one on the Models screen</Button>
                  : s.preset?.library && <a className={LINK} href={s.preset.library} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />Open its model downloader</a>}
              </div>
            )}
            {chat.length > 0 && (
              <fieldset className="border-t border-rule">
                <legend className="sr-only">Models on {s.label}</legend>
                {chat.map((m) => {
                  const on = pick?.server.baseUrl === s.baseUrl && pick.model.id === m.id;
                  return (
                    <label key={m.id} className={cx('flex cursor-pointer items-center gap-3 border-b border-rule px-3 py-2 last:border-b-0 hover:bg-raised', on && 'bg-live-soft')}>
                      <input type="radio" name="local-model" className="size-4" checked={on} onChange={() => choose(s, m)} />
                      <span className="min-w-0 flex-1 truncate font-mono text-note text-ink">{m.id}</span>
                      <span className="hidden text-meta text-muted sm:inline">{toolsText(m)}</span>
                      <span className="w-16 text-end text-meta text-muted tabular-nums">{m.bytes === null ? '' : bytes(m.bytes)}</span>
                    </label>
                  );
                })}
                {hidden > 0 && <p className="px-3 py-2 text-meta text-faint">{plural(hidden, 'model')} left out: {hidden === 1 ? 'it only turns' : 'they only turn'} text into numbers for search and cannot chat.</p>}
              </fieldset>
            )}
          </section>
        );
      })}
      <p className="text-note text-muted">
        Codex drives a model here, and works only through tool calls: the model must handle them, and the server must offer the Responses API. Many small models answer well and still fail at real work. Test it before you rely on it.
      </p>
      {pick && (
        <div className="space-y-4 border-t border-rule pt-4">
          <NameField value={label} onChange={setLabel} />
          <ToolTest body={pick.server.providerId ? { providerId: pick.server.providerId, model: pick.model.id } : { baseUrl: pick.server.baseUrl, protocol: pick.server.protocol, model: pick.model.id }}
            note="Asks the model once to call a harmless tool. Nothing leaves this computer." result={probe} onResult={setProbe} />
          {failure && <Notice tone="bad" title="Not saved">{failure}</Notice>}
          <SaveRow busy={busy} disabled={!label.trim()} onSave={() => void save()} note={`Adds ${pick.server.label} to your providers if it is not there yet. Your prompts and code stay on this computer.`} />
        </div>
      )}
    </div>
  );
}
