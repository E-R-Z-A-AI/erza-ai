import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import type { ModelsResponse, ProvidersResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { focusNext } from '../../shared/draft.ts';
import { Bidi, Button, Popover, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const POP = 'chat-model-pop';
type Pick = { providerId: string; model: string } | { adapter: 'subscription'; url: string; providerId: ''; keyEnv: '' };

// Shows the model behind the Chat role and switches it through the Models screen's own route.
export function ChatModelControl({ onGo }: { onGo: (view: string) => void }) {
  const models = useResource<ModelsResponse>('/api/models');
  const providers = useResource<ProvidersResponse>('/api/providers');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = models.data?.categories.find((c) => c.category === 'chat');
  if (!view) return null;
  const s = view.settings;
  const current = providers.data?.providers.find((p) => p.id === s.providerId);
  const sub = s.adapter === 'subscription' ? view.subscriptions.find((x) => `cli://${x.runtime}` === s.url) : null;
  const name = view.ready ? (sub?.label ?? (s.model || current?.label || view.host)) : null;
  const groups = (providers.data?.providers ?? []).filter((p) => !p.implicit && view.protocols.includes(p.protocol))
    .map((p) => ({ id: p.id, label: p.label, models: p.models.filter((m) => !view.avoid.includes(m)) })).filter((g) => g.models.length);
  const choose = async (body: Pick, close: () => void) => {
    setBusy(true); setError(null);
    try { models.replace(await api<ModelsResponse>('/api/models/chat', { method: 'PUT', body })); void providers.reload(); close(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const row = (on: boolean) => cx('flex w-full items-center gap-2 min-h-10 rounded-box px-3 py-2 text-start text-note hover:bg-bubble-hi disabled:opacity-60', on && 'font-medium');
  return (
    <>
      <button type="button" popoverTarget={POP} aria-haspopup="dialog" aria-label={`Chat model: ${name ?? 'not set up'}`} title="Chat model"
        className="inline-flex h-8.5 max-w-[9rem] items-center gap-1 rounded-full px-2.5 text-label font-medium text-muted hover:bg-bubble-hi hover:text-ink max-sm:max-w-[6.5rem]">
        <Bidi className="min-w-0 truncate" line>{name ?? 'No model'}</Bidi><ChevronDown aria-hidden className="size-3.5 shrink-0" />
      </button>
      <Popover id={POP} label="Choose the chat model" className="w-[min(22rem,100vw-2rem)]">
        {(close) => (
          <div className="flex flex-col p-2">
            <p className="px-3 pt-1 pb-2 text-meta text-muted">ERZA answers with this model. It is the Chat model on the Models screen.</p>
            {view.subscriptions.map((x) => (
              <button key={x.runtime} type="button" disabled={busy} className={row(sub?.runtime === x.runtime)} onClick={() => void choose({ adapter: 'subscription', url: `cli://${x.runtime}`, providerId: '', keyEnv: '' }, close)}>
                <Check aria-hidden className={cx('size-4 shrink-0 text-live', sub?.runtime !== x.runtime && 'invisible')} />{x.label}
              </button>
            ))}
            {groups.map((g) => (
              <div key={g.id} role="group" aria-label={g.label}>
                <p className="px-3 pt-2 pb-1 text-meta font-medium text-faint">{g.label}</p>
                {g.models.map((m) => {
                  const on = !sub && s.providerId === g.id && s.model === m;
                  return (
                    <button key={m} type="button" disabled={busy} className={row(on)} onClick={() => void choose({ providerId: g.id, model: m }, close)}>
                      <Check aria-hidden className={cx('size-4 shrink-0 text-live', !on && 'invisible')} /><span className="min-w-0 truncate font-mono">{m}</span>
                    </button>
                  );
                })}
              </div>
            ))}
            {error && <p role="alert" className="px-3 py-2 text-note text-bad">{error}</p>}
            {!groups.length && !view.subscriptions.length && <p className="px-3 py-2 text-note text-muted">No chat model is set up yet.</p>}
            <Button tone="quiet" className="mt-2 self-start" onClick={() => { close(); focusNext('models', 'services'); onGo('models'); }}>{view.ready || groups.length ? 'More in Models' : 'Set up a model'}</Button>
          </div>
        )}
      </Popover>
    </>
  );
}
