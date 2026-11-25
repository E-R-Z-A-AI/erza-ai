import { ExternalLink, FlaskConical, Lock, ShieldCheck } from 'lucide-react';
import { useId, useState } from 'react';
import type { ProvidersResponse, ProviderView } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, INPUT, Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import type { ScreenProps } from './screen.ts';
import { LINK } from './SetupRowView.tsx';

const SELECT = 'h-10 w-full max-w-md rounded-[14px] border border-field bg-paper px-3 text-body text-ink';

// The existing provider routes, in their order: add the service, store the key in the vault, agree to its host, test.
export function KeysScreen({ w }: Pick<ScreenProps, 'w'>) {
  const { data, error, replace } = useResource<ProvidersResponse>('/api/providers');
  const ids = { service: useId(), key: useId(), kept: useId() };
  const [choice, setChoice] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [savedFor, setSavedFor] = useState<string | null>(null);
  if (!data) return error ? <Notice tone="bad" title={w.loadFailed}><span dir="auto">{error}</span></Notice> : <p role="status" className="text-body text-muted">{w.checking}</p>;

  const added = data.providers.filter((p) => !p.implicit && !p.local);
  const known = data.presets.filter((x) => !x.local && !added.some((p) => p.baseUrl === x.baseUrl));
  const provider: ProviderView | undefined = added.find((p) => p.id === choice);
  const preset = known.find((x) => `preset:${x.id}` === choice);
  const keyPage = (preset ?? data.presets.find((x) => x.baseUrl === provider?.baseUrl))?.keyPage;
  const needsKey = Boolean(preset) || (provider && provider.key.kind !== 'stored');

  const step = async (name: string, work: () => Promise<void>) => {
    setBusy(name); setFailure(null);
    try { await work(); } catch (e) { setFailure((e as Error).message); } finally { setBusy(null); }
  };
  const save = () => step('save', async () => {
    let id = provider?.id;
    if (!id && preset) {
      const next = await api<ProvidersResponse>('/api/providers', { method: 'POST', body: { label: preset.label, protocol: preset.protocol, baseUrl: preset.baseUrl, key: { kind: 'none' }, notes: '' } });
      id = next.providers.find((p) => !p.implicit && p.baseUrl === preset.baseUrl)?.id;
      replace(next);
    }
    if (!id) return;
    const value = key;
    setKey('');
    replace(await api<ProvidersResponse>(`/api/providers/${encodeURIComponent(id)}/key`, { method: 'PUT', body: { value } }));
    setChoice(id);
    setSavedFor(id);
  });
  const consent = (id: string) => step('consent', async () => { replace(await api<ProvidersResponse>(`/api/providers/${encodeURIComponent(id)}/consent`, { method: 'POST' })); });
  const test = (id: string) => step('test', async () => { replace(await api<ProvidersResponse>(`/api/providers/${encodeURIComponent(id)}/test`, { method: 'POST' })); });

  return (
    <div className="space-y-5">
      <p className="max-w-[60ch] text-body text-muted">{w.keys.sub}</p>
      <label htmlFor={ids.service} className="block max-w-md space-y-1.5">
        <span className="text-note font-medium text-muted">{w.keys.service}</span>
        <select id={ids.service} className={SELECT} value={choice} onChange={(e) => { setChoice(e.target.value); setKey(''); setFailure(null); setSavedFor(null); }}>
          <option value="">{w.keys.choose}</option>
          {added.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          {known.map((x) => <option key={x.id} value={`preset:${x.id}`}>{x.label}</option>)}
        </select>
      </label>

      {(preset || provider) && needsKey && (data.storedKeys ? (
        <div className="max-w-md space-y-2">
          <label htmlFor={ids.key} className="block space-y-1">
            <span className="text-note font-medium text-muted">{w.keys.key}</span>
            <input id={ids.key} type="password" autoComplete="off" spellCheck={false} dir="ltr" aria-describedby={ids.kept} className={`${INPUT} h-10! font-mono`} value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <p id={ids.kept} className="flex items-start gap-2 text-note text-muted"><Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />{w.keys.kept}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button busy={busy === 'save'} disabled={!key.trim()} onClick={() => void save()}>{w.keys.save}</Button>
            {keyPage && <a className={LINK} href={keyPage} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="size-3.5" />{w.keys.getKey}</a>}
          </div>
        </div>
      ) : <Notice tone="warn" title={w.keys.noVault} />)}

      {provider && provider.key.kind === 'stored' && (
        <div className="space-y-3">
          {savedFor === provider.id && <p role="status" className="text-note text-ok">{w.keys.saved(provider.label)}</p>}
          {!provider.consentAt
            ? <Notice tone="warn" title={w.keys.consentTitle(provider.host ?? provider.baseUrl)} action={<Button icon={ShieldCheck} busy={busy === 'consent'} onClick={() => void consent(provider.id)}>{w.keys.agree}</Button>}>{w.keys.consentBody}</Notice>
            : <div className="flex flex-wrap items-center gap-3">
              <Button icon={FlaskConical} busy={busy === 'test'} onClick={() => void test(provider.id)}>{w.keys.test}</Button>
              {provider.health.state === 'ok' && <span role="status" className="text-note text-ok">{w.keys.works(provider.models.length)}</span>}
            </div>}
          {provider.health.state === 'failed' && <Notice tone="bad" title={w.keys.testFailed}><span dir="auto">{provider.health.detail}</span></Notice>}
        </div>
      )}
      {failure && <Notice tone="bad" title={w.failed}><span dir="auto">{failure}</span></Notice>}
      <p className="max-w-[60ch] border-t border-rule pt-4 text-note text-muted">{w.keys.without}</p>
    </div>
  );
}
