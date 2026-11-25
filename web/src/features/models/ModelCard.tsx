import { CheckCircle2, CircleDashed, FlaskConical, MinusCircle, RotateCcw, Save, Settings2, ShieldCheck, ShieldOff, XCircle } from 'lucide-react';
import { useState } from 'react';
import type { ModelAdapter, ModelCategory, ModelCategoryView, ModelDiarize, ModelHealthState, ModelSettings, ModelsResponse, ProviderView, SubscriptionRuntime } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { bytes, when } from '../../shared/format.ts';
import type { StateLook } from '../../shared/status.ts';
import { Button, Details, INPUT, NextStep, Notice, Panel, StateCell, StateText } from '../../shared/ui.tsx';
import { WORDS } from '../../shared/words.ts';
import { ModelPicker, ProviderSelect } from './ProviderPicker.tsx';
import { RoleSource } from './RoleSource.tsx';

// plain: what it does, as the person would name it; title: the technical term, kept beside it.
const CATEGORY_TEXT: Record<ModelCategory, { plain: string; title: string; line: string; test: (sample: boolean) => string; optional?: string }> = {
  embeddings: { plain: 'Search by meaning', title: 'Embeddings', line: 'Lets Knowledge search by meaning, and across Arabic and English.', test: () => 'Turns the word "hello" into numbers once, to check it answers.' },
  transcription: { plain: 'Recordings to text', title: 'Transcription', line: 'Turns recordings into text with timestamps, so what was said can be searched.', test: (sample) => (sample ? 'Sends your test sample once and checks the text that comes back.' : 'Checks that the service answers. No file is sent.') },
  ocr: { plain: 'Text from scans', title: 'OCR', line: 'Reads the text in scans, photos and PDFs, so they can be searched like any document.', test: (sample) => (sample ? 'Sends your test sample once and checks the text that comes back.' : 'Checks that the service answers. No file is sent.') },
  chat: { plain: 'Quick assistant', title: 'Chat', line: 'Lets the quick assistant decide what you asked for, and answer short questions from your memory and knowledge.', test: () => 'Asks it to reply with one word, to check it answers.' },
  decisions: { plain: 'Typed decisions', title: 'System One (Jev, Laya)', line: 'Answers typed questions about a text, a choice, a yes/no probability or a score, so features can decide in code.', test: () => 'Asks one yes/no question about a fixed sentence, to check it answers.', optional: 'Optional. Nothing in ERZA asks for typed decisions yet; set it up only if you have a TypeSafe key for Jev or run Laya on this computer.' },
};
const ADAPTER_LABEL: Record<ModelAdapter, string> = { 'openai-compatible': 'OpenAI-compatible API', ollama: 'Ollama', 'whisper-cpp': 'whisper.cpp server', systemone: 'System One API (Jev, Laya)', subscription: 'Subscription' };
const SUBSCRIPTION = 'subscription:';
const DIARIZE_LABEL: Record<ModelDiarize, string> = { off: 'Off', 'openai-diarized-json': 'OpenAI diarized_json (a diarizing model is required)', 'whisper-cpp': 'whisper.cpp stereo diarization' };
const DIARIZE_FOR: Partial<Record<ModelAdapter, ModelDiarize>> = { 'openai-compatible': 'openai-diarized-json', 'whisper-cpp': 'whisper-cpp' };
const HEALTH: Record<ModelHealthState, StateLook> = {
  ok: { label: 'Answered', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
  'not-tested': { label: 'Not tested', tone: 'neutral', icon: CircleDashed },
};
const SELECT = 'h-9 w-full rounded-box border border-rule-strong bg-paper px-2.5 text-body text-ink';

type Draft = Omit<ModelSettings, 'accepts' | 'dimensions'> & { accepts: string; dimensions: string };
// The prefix is edited on one line, so a newline shows as a literal \n, as in ACC_MODEL_EMBEDDINGS_QUERY_PREFIX.
const toDraft = (s: ModelSettings): Draft => ({ ...s, accepts: s.accepts.join(', '), dimensions: s.dimensions === null ? '' : String(s.dimensions), queryPrefix: s.queryPrefix.replaceAll('\n', '\\n') });

function changes(draft: Draft, s: ModelSettings): Partial<Record<keyof ModelSettings, unknown>> {
  const accepts = draft.accepts.split(',').map((m) => m.trim()).filter(Boolean);
  const out: Partial<Record<keyof ModelSettings, unknown>> = {};
  if (draft.adapter !== s.adapter) out.adapter = draft.adapter;
  for (const key of ['providerId', 'url', 'model', 'keyEnv', 'sample'] as const) if (draft[key].trim() !== s[key]) out[key] = draft[key].trim();
  if (draft.dimensions !== (s.dimensions === null ? '' : String(s.dimensions))) out.dimensions = draft.dimensions ? Number(draft.dimensions) : null;
  if (accepts.join(',') !== s.accepts.join(',')) out.accepts = accepts;
  if (draft.diarize !== s.diarize) out.diarize = draft.diarize;
  if (draft.enabled !== s.enabled) out.enabled = draft.enabled;
  const prefix = draft.queryPrefix.replaceAll('\\n', '\n').trim();
  if (prefix !== s.queryPrefix) out.queryPrefix = prefix;
  return out;
}

export function ModelCard({ view, providers, onChange }: { view: ModelCategoryView; providers: ProviderView[]; onChange: (next: ModelsResponse) => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setup, setSetup] = useState(false);
  const d = draft ?? toDraft(view.settings);
  const changed = changes(d, view.settings);
  const files = view.category === 'transcription' || view.category === 'ocr';
  const text = CATEGORY_TEXT[view.category];
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft({ ...d, [key]: value });

  const act = async (label: string, path: string, method: string, body?: unknown) => {
    setBusy(label); setError(null);
    try { onChange(await api<ModelsResponse>(`/api/models/${view.category}${path}`, { method, body })); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(null); }
  };
  const save = () => void act('save', '', 'PUT', changed).then((ok) => ok && setDraft(null));
  const reset = () => void act('reset', '', 'PUT', Object.fromEntries(view.saved.map((k) => [k, null]))).then((ok) => ok && setDraft(null));

  const look: StateLook = !view.host || !view.settings.adapter ? { label: text.optional ? 'Optional' : 'Not set up', tone: 'neutral', icon: MinusCircle }
    : view.cloud && !view.consent ? { label: 'Needs your OK', tone: 'warn', icon: ShieldCheck, hint: 'Nothing is sent until you agree' }
      : !view.ready ? { label: 'Not in use', tone: 'neutral', icon: MinusCircle, hint: view.problem ?? undefined }
        : view.health.state === 'ok' ? { ...HEALTH.ok, label: 'Working' } : HEALTH[view.health.state];
  const runtime = d.adapter === 'subscription' ? d.url.replace(/^cli:\/\//, '') as SubscriptionRuntime : null;
  const labelOf = (r: string) => view.subscriptions.find((x) => x.runtime === r)?.label ?? `${r} subscription`;
  const runtimes = [...new Set([...view.subscriptions.map((x) => x.runtime as string), ...(runtime ? [runtime] : [])])];
  const pick = (value: string) => {
    if (value.startsWith(SUBSCRIPTION)) return setDraft({ ...d, adapter: 'subscription', url: `cli://${value.slice(SUBSCRIPTION.length)}`, keyEnv: '', diarize: 'off' });
    const adapter = (value || null) as ModelAdapter | null;
    setDraft({ ...d, adapter, url: d.adapter === 'subscription' ? '' : d.url, diarize: adapter && DIARIZE_FOR[adapter] === d.diarize ? d.diarize : 'off' });
  };
  const place = view.settings.adapter === 'subscription' && view.host ? `Your ${labelOf(view.host)}, through the program on this computer: data leaves your computer` : !view.host ? 'No address yet' : view.cloud ? `Cloud service at ${view.host}: data leaves your computer` : 'On this computer';
  const tested = view.health.state !== 'not-tested';

  return (
    <Panel label={text.title} title={<span className="flex flex-wrap items-baseline gap-x-2">{text.plain}<span className="text-meta font-normal text-faint">{text.title}</span></span>} action={<StateCell size="sm" look={look} />}>
      <div className="space-y-4 p-4">
        <div className="space-y-1">
          <p className="text-body text-ink">{text.line}</p>
          <p className="text-meta text-muted">{place}{view.host ? ` · today ${view.usage.calls} of ${view.usage.limit} calls` : ''}</p>
        </div>
        <RoleSource view={view} providers={providers} busy={busy === 'switch'} onSwitch={(providerId, model) => void act('switch', '', 'PUT', { providerId, model }).then((ok) => ok && setDraft(null))} />
        {error && <Notice tone="bad" title="That did not work">{error}</Notice>}

        {view.cloud && !view.consent ? (
          <Notice tone="warn" title={`Nothing is sent to ${view.host} until you agree`}
            action={<Button icon={ShieldCheck} busy={busy === 'consent'} onClick={() => void act('consent', '/consent', 'POST')}>I agree</Button>}>
            What leaves your computer: {view.sends}
          </Notice>
        ) : !view.ready ? (
          <NextStep note={(!view.host && text.optional) || (view.problem ?? 'Choose a provider under Settings and save it.')}>
            {!setup && <Button icon={Settings2} onClick={() => setSetup(true)}>Set it up</Button>}
          </NextStep>
        ) : (
          <NextStep note={text.test(!!view.settings.sample)}>
            <Button icon={FlaskConical} busy={busy === 'test'} onClick={() => void act('test', '/test', 'POST')}>{tested ? WORDS.testAgain : WORDS.test}</Button>
            {tested && <span className="flex min-w-0 flex-1 items-center gap-2 text-note text-muted"><StateText look={HEALTH[view.health.state]} /><span className="min-w-0 truncate" title={view.health.detail}>{view.health.at ? `${when(view.health.at)}: ` : ''}{view.health.detail}</span></span>}
          </NextStep>
        )}

        <Details label="Settings" open={setup} onToggle={setSetup}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <ProviderSelect providers={providers} value={d.providerId} onChange={(v) => set('providerId', v)} protocols={view.protocols} none="None: type the address here" />
            {d.providerId ? <ModelPicker providerId={d.providerId} value={d.model} onChange={(v) => set('model', v)} /> : <>
            <label className="flex flex-col gap-1 text-label font-medium text-faint">Adapter
              <select value={runtime ? `${SUBSCRIPTION}${runtime}` : d.adapter ?? ''} onChange={(e) => pick(e.target.value)} className={SELECT}>
                <option value="">None</option>
                {view.adapters.filter((a) => a !== 'subscription').map((a) => <option key={a} value={a}>{ADAPTER_LABEL[a]}</option>)}
                {runtimes.map((r) => <option key={r} value={`${SUBSCRIPTION}${r}`}>{labelOf(r)}</option>)}
              </select>
              {runtime && <span className="font-normal text-faint">Uses the program's own sign-in, never a key, and it gets no tools. Each reply starts the program, so it takes a few seconds.</span>}
            </label>
            {!runtime && <TextField label="Base URL" value={d.url} onChange={(v) => set('url', v)} placeholder={d.adapter === 'openai-compatible' ? 'https://host/v1' : 'http://localhost:port'} />}
            <TextField label="Model" value={d.model} onChange={(v) => set('model', v)} placeholder={runtime ? "Optional: the program's default model" : d.adapter === 'whisper-cpp' ? 'Optional: the server loads its own' : d.adapter === 'systemone' ? 'jev-latest for Jev; multilingual or english for Laya' : 'Model id from your provider'} />
            {!runtime && <TextField label="Key environment variable" value={d.keyEnv} onChange={(v) => set('keyEnv', v)} placeholder="Name only, e.g. MY_PROVIDER_KEY" mono
              hint={d.keyEnv && !view.keyPresent ? 'Not set in the environment ERZA started with.' : 'ERZA reads the key from this variable and never stores it.'} />}
            </>}
            {view.category === 'embeddings' && <TextField label="Dimensions" value={d.dimensions} onChange={(v) => set('dimensions', v.replace(/\D/g, ''))} placeholder="Vector size your model produces" mono
              hint="Fewer than the model produces cuts each vector short. Changing it means stored vectors must be rebuilt." />}
            {view.category === 'embeddings' && <TextField label="Query prefix (optional)" value={d.queryPrefix} onChange={(v) => set('queryPrefix', v)} placeholder="Instruct: …\nQuery: " mono
              hint={'Put before every search question, never before documents, for models that expect an instruction. Write a line break as \\n.'} />}
            {files && <TextField label="Accepted file types" value={d.accepts} onChange={(v) => set('accepts', v)} placeholder="image/png, image/jpeg" mono
              hint={view.category === 'ocr' ? 'Add application/pdf only if your provider reads PDFs.' : undefined} />}
            {files && <TextField label="Test sample (optional)" value={d.sample} onChange={(v) => set('sample', v)} placeholder="Full path to a file made for testing" mono
              hint="Without one, a test only checks that the service answers. Never point it at a personal file." />}
            {view.category === 'transcription' && (
              <label className="flex flex-col gap-1 text-label font-medium text-faint">Speaker labels
                <select value={d.diarize} onChange={(e) => set('diarize', e.target.value as ModelDiarize)} className={SELECT}>
                  {(['off', DIARIZE_FOR[d.adapter ?? 'ollama']] as (ModelDiarize | undefined)[]).filter((v): v is ModelDiarize => !!v).map((v) => <option key={v} value={v}>{DIARIZE_LABEL[v]}</option>)}
                </select>
                <span className="font-normal text-faint">Speaker labels depend on the provider and model; only some can tell speakers apart.</span>
              </label>
            )}
          </div>
          <label className="flex items-center gap-2 text-body text-ink">
            <input type="checkbox" className="size-4" checked={d.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Use this service
          </label>
          <div className="flex flex-wrap gap-2">
            <Button icon={Save} busy={busy === 'save'} disabled={Object.keys(changed).length === 0} onClick={save}>Save</Button>
            {view.saved.length > 0 && <Button tone="quiet" icon={RotateCcw} busy={busy === 'reset'} onClick={reset} title={`Saved here: ${view.saved.join(', ')}`}>Use environment defaults</Button>}
          </div>
          {view.cloud && view.consent && (
            <Notice tone="neutral" title={`You agreed ${when(view.consent)} to send data to ${view.host}`}
              action={<Button tone="danger" icon={ShieldOff} busy={busy === 'revoke'} onClick={() => void act('revoke', '/revoke', 'POST')}>Withdraw consent</Button>}>
              What leaves your computer: {view.sends}
            </Notice>
          )}
          <p className="text-note text-muted">Today: {view.usage.calls} of {view.usage.limit} calls, {bytes(view.usage.bytesSent)} sent{view.usage.failures ? `, ${view.usage.failures} failed` : ''}.</p>
        </Details>
      </div>
    </Panel>
  );
}

function TextField({ label, value, onChange, placeholder, hint, mono }: { label: string; value: string; onChange: (v: string) => void; placeholder: string; hint?: string; mono?: boolean }) {
  return (
    <label className="flex flex-col gap-1 text-label font-medium text-faint">{label}
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} spellCheck={false} className={mono ? `${INPUT} font-mono` : INPUT} />
      {hint && <span className="font-normal text-faint">{hint}</span>}
    </label>
  );
}
