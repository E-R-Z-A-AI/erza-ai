import { ArrowRight, CheckCircle2, Download, Loader2, Sparkles, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ModelPull, ModelPullResponse, SetupAnswers, SetupItem, SetupResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Button, Notice, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { applySetup, type SetupOutcome } from './applySetup.ts';
import { CATEGORY_NAME } from './providerText.ts';

const SEGMENT = 'h-8 rounded-box border px-3 text-body font-medium transition-colors';
const label = (c: { label: string; model: string } | null) => (c ? `${c.label}${c.model ? ` · ${c.model}` : ''}` : 'Not set up');

function Choice<T extends string>({ name, value, onChange, options }: { name: string; value: T; onChange: (v: T) => void; options: { value: T; text: string }[] }) {
  return (
    <div role="radiogroup" aria-label={name} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`${SEGMENT} ${value === o.value ? 'border-live bg-live-soft text-ink' : 'border-rule-strong bg-paper text-muted hover:text-ink'}`}>{o.text}</button>
      ))}
    </div>
  );
}

// Starts Ollama's own download, only on a click, and says when it is in so the recommendation can use it.
function DownloadStep({ item, onDone }: { item: SetupItem; onDone: () => void }) {
  const { download } = item;
  const [pull, setPull] = useState<ModelPull | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const path = download && `/api/providers/${encodeURIComponent(download.providerId)}/pull`;
  const running = pull?.state === 'running';
  useEffect(() => {
    if (!running || !path) return;
    const timer = setInterval(() => void api<ModelPullResponse>(path).then((r) => { setPull(r.pull); if (r.pull?.state === 'done') done.current(); }).catch(() => {}), settings.modelPullPollMs);
    return () => clearInterval(timer);
  }, [running, path]);
  if (!download || !path) return null;
  const start = () => { setError(null); api<ModelPullResponse>(path, { method: 'POST', body: { name: download.name } }).then((r) => setPull(r.pull)).catch((e: Error) => setError(e.message)); };
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button icon={Download} busy={running} onClick={start}>{running ? 'Downloading' : `Download ${download.name}`}</Button>
      {pull?.state === 'failed' && <span className="text-note text-bad">{pull.error ?? 'The download failed.'}</span>}
      {error && <span className="text-note text-bad">{error}</span>}
    </span>
  );
}

function Row({ item, onDownloaded }: { item: SetupItem; onDownloaded: () => void }) {
  const { choice, current, keep } = item;
  return (
    <li className="space-y-1 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-item font-semibold text-ink">{CATEGORY_NAME[item.category]}</h3>
        {choice && keep && <span className="text-note text-faint">Keep as it is</span>}
      </div>
      {choice && !keep && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-body text-ink">
          <span className="text-muted">{label(current)}</span><ArrowRight aria-hidden className="size-4 shrink-0 text-faint rtl:-scale-x-100" />
          <span className="font-medium">{label({ label: choice.provider.label, model: choice.model })}</span>
        </p>
      )}
      {choice && keep && <p className="text-body text-ink">{label(current)}</p>}
      <p className="text-note text-muted">{item.note}</p>
      {!choice && item.download && <DownloadStep item={item} onDone={onDownloaded} />}
      {choice && !keep && item.category === 'embeddings' && current?.ready && <p className="text-note text-warn">Changing this rebuilds search from your files.</p>}
      {choice && !keep && !choice.local && <p className="text-note text-muted">Sends its requests to {choice.host}, which you already agreed to.</p>}
    </li>
  );
}

export function QuickSetup({ open: initiallyOpen, onApplied }: { open: boolean; onApplied: () => void }) {
  const [answers, setAnswers] = useState<SetupAnswers | null>(null);
  const [open, setOpen] = useState(initiallyOpen);
  const query = answers ? `?where=${answers.where}&arabic=${answers.arabic ? 1 : 0}` : '';
  const { data, error, reload } = useResource<SetupResponse>(open ? `/api/models/setup${query}` : null);
  const [busy, setBusy] = useState(false);
  const [outcomes, setOutcomes] = useState<SetupOutcome[] | null>(null);
  const a = answers ?? data?.answers ?? null;
  const changes = data?.items.filter((i) => i.choice && !i.keep) ?? [];

  const apply = async () => {
    setBusy(true);
    setOutcomes(await applySetup(changes));
    setBusy(false);
    setAnswers(a);
    onApplied();
    void reload();
  };
  const ask = (next: Partial<SetupAnswers>) => { if (a) { setAnswers({ ...a, ...next }); setOutcomes(null); } };

  return (
    <Panel label="Quick setup" title={<span className="flex items-center gap-2"><Sparkles aria-hidden className="size-4 text-live" />Quick setup</span>}
      action={<Button tone={open ? 'quiet' : 'primary'} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Recommend a setup'}</Button>}>
      {!open ? <p className="px-4 py-3 text-body text-muted">Looks at this computer and the models on it, then recommends one working setup for all five services.</p> : (
        <div className="divide-y divide-rule">
          {error && !data && <div className="p-4"><Notice tone="bad" title="Could not look at this computer" onRetry={() => void reload()}>{error}</Notice></div>}
          {!data && !error && <p className="flex items-center gap-2 px-4 py-3 text-body text-muted"><Loader2 aria-hidden className="size-4 animate-spin" />Looking at this computer…</p>}
          {data && a && <>
            <div className="space-y-3 px-4 py-3">
              <p className="text-body text-ink">
                This computer: {data.machine.ramGb} GB memory{data.machine.gpu ? `, ${data.machine.gpu.name} with ${data.machine.gpu.vramGb} GB` : data.machine.unifiedMemory ? ', memory shared with its graphics' : ', no graphics card found'}.
              </p>
              <p className="text-note text-muted">
                Found: {data.sources.filter((s) => s.running).map((s) => `${s.label}${s.models ? ` (${s.models} model${s.models === 1 ? '' : 's'})` : ''}`).join(', ') || 'no model server running'}.
              </p>
              <div className="flex flex-wrap gap-x-8 gap-y-3">
                <div className="space-y-1.5">
                  <p className="text-label font-medium text-faint">Where may models run?</p>
                  <Choice name="Where may models run" value={a.where} onChange={(where) => ask({ where })} options={[{ value: 'local', text: 'On this computer only' }, { value: 'cloud', text: 'Online allowed' }]} />
                </div>
                <div className="space-y-1.5">
                  <p className="text-label font-medium text-faint">Languages</p>
                  <Choice name="Languages" value={a.arabic ? 'both' : 'english'} onChange={(v) => ask({ arabic: v === 'both' })} options={[{ value: 'both', text: 'Arabic and English' }, { value: 'english', text: 'English only' }]} />
                </div>
              </div>
            </div>
            <ul className="divide-y divide-rule">{data.items.map((i) => <Row key={i.category} item={i} onDownloaded={() => void reload()} />)}</ul>
            <div className="space-y-3 px-4 py-3">
              {outcomes && (
                <ul aria-label="Results" className="space-y-1">
                  {outcomes.map((o) => (
                    <li key={o.category} className="flex items-start gap-2 text-body">
                      {o.ok ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" /> : <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-bad" />}
                      <span><span className="font-medium text-ink">{CATEGORY_NAME[o.category]}</span> <span className="text-muted">{o.ok ? 'answered:' : 'did not answer:'} {o.detail}</span></span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button tone="primary" size="lg" busy={busy} disabled={changes.length === 0} onClick={() => void apply()}>
                  {changes.length === 0 ? 'Nothing to change' : `Apply ${changes.length} change${changes.length === 1 ? '' : 's'}`}
                </Button>
                <span className="text-note text-muted">Each changed service is tested once. Nothing goes online without the OK you already gave.</span>
              </div>
            </div>
          </>}
        </div>
      )}
    </Panel>
  );
}
