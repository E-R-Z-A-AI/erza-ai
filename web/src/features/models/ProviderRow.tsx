import { ArrowRight, CheckCircle2, FolderInput, Settings2, ExternalLink, FlaskConical, KeyRound, Pencil, ShieldCheck, ShieldOff, Trash2, XCircle } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { ModelCategory, ModelCategoryView, ProvidersResponse, ProviderView } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { when } from '../../shared/format.ts';
import type { StateLook } from '../../shared/status.ts';
import { Bidi, Button, Details, Facts, NextStep, Notice, StateCell } from '../../shared/ui.tsx';
import { WORDS } from '../../shared/words.ts';
import { ProviderKeyForm } from './ProviderKeyForm.tsx';
import { CATEGORY_NAME, HEALTH_LOOK, keyLook, PROTOCOL_LABEL } from './providerText.ts';

const SELECT = 'h-8 rounded-box border border-rule-strong bg-paper px-2 text-body text-ink';
const ORIGIN = { environment: "From ERZA's settings", inline: 'Typed where it is used' } as const;
export const OPEN_KEY_EVENT = 'erza:open-provider-key';
export const providerAnchor = (id: string) => `provider-${id}`;

function statusOf(p: ProviderView): StateLook {
  if (p.implicit) return { label: ORIGIN[p.implicit], tone: 'neutral', icon: Settings2 };
  if (p.keyState === 'env-missing' || (p.key.kind === 'stored' && p.keyState !== 'stored')) return { label: 'Key missing', tone: 'bad', icon: XCircle };
  if (!p.local && !p.consentAt) return { label: 'Needs your OK', tone: 'warn', icon: ShieldCheck, hint: 'Nothing is sent until you agree' };
  if (p.health.state === 'ok') return { label: 'Working', tone: 'ok', icon: CheckCircle2 };
  return HEALTH_LOOK[p.health.state];
}

// One provider: what it is in a line, one status, the one step it needs (consent, then a test, then a category), facts folded away.
export function ProviderRow({ provider: p, hidden, storedKeys, docs, categories, onChange, onEdit, onUse }: {
  provider: ProviderView; hidden: boolean; storedKeys: boolean; docs: string | null; categories: ModelCategoryView[];
  onChange: (next: ProvidersResponse) => void; onEdit: () => void; onUse: (category: ModelCategory, providerId: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keyOpen, setKeyOpen] = useState(false);
  useEffect(() => {
    const open = (e: Event) => { if ((e as CustomEvent<string>).detail === p.id) { setKeyOpen(true); document.getElementById(providerAnchor(p.id))?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } };
    window.addEventListener(OPEN_KEY_EVENT, open);
    return () => window.removeEventListener(OPEN_KEY_EVENT, open);
  }, [p.id]);
  const keyed = storedKeys && !p.implicit && (p.key.kind === 'stored' || !p.local);
  const free = categories.filter((c) => c.protocols.includes(p.protocol) && c.settings.providerId !== p.id);
  const [target, setTarget] = useState<ModelCategory | ''>('');
  const chosen = target || free.find((c) => !c.ready)?.category || free[0]?.category || '';

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label); setError(null);
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const act = (label: string, path: string, method = 'POST') => run(label, async () => {
    if (label === 'remove' && !window.confirm(`Remove the model service ${p.label}?${p.key.kind === 'stored' ? ' Its stored key is deleted too.' : ''}`)) return;
    onChange(await api<ProvidersResponse>(`/api/providers/${encodeURIComponent(p.id)}${path}`, { method }));
  });

  const place = p.local ? 'on this computer' : `in the cloud at ${p.host}`;
  const plain = `${PROTOCOL_LABEL[p.protocol]} ${place}. ${p.usedBy.length ? `Used by ${p.usedBy.map((u) => u.label).join(', ')}.` : 'Not used yet.'}`;
  const status = statusOf(p);
  const keyMissing = status.label === 'Key missing';
  const tested = p.health.state !== 'not-tested';

  const served = p.usedBy.filter((u) => u.kind === 'category');
  const agents = p.usedBy.filter((u) => u.kind === 'agent');
  // A registry entry with the same address, then the services that used the address point at it; the settings file is not touched.
  const adopt = () => run('adopt', async () => {
    const next = await api<ProvidersResponse>('/api/providers', { method: 'POST', body: { label: `${p.host ?? p.baseUrl} (${PROTOCOL_LABEL[p.protocol]})`, protocol: p.protocol, baseUrl: p.baseUrl, key: p.key, notes: p.implicit === 'environment' ? "Made from the address in ERZA's settings." : 'Made from an address typed on a service card.' } });
    const made = next.providers.filter((x) => !x.implicit && x.baseUrl === p.baseUrl && x.protocol === p.protocol).at(-1);
    onChange(next);
    if (made) for (const u of served) await onUse(u.id as ModelCategory, made.id);
  });
  const next = p.implicit
    ? <NextStep note={<>
        {p.implicit === 'environment'
          ? <>This address comes from ERZA's startup environment, so it can only be changed there. </>
          : <>This address was typed straight into {p.usedBy.map((u) => u.label).join(', ')}. </>}
        {served.length > 0 && <>Manage it here to test it and switch models in one place; {p.implicit === 'environment' ? 'the settings file stays as it is and applies again if you choose its defaults' : 'nothing else changes'}{p.local ? '' : ', and you are asked for your OK for its host again'}. </>}
        {agents.length > 0 && <>Agents that typed it keep it: change those on the Agents screen.</>}
      </>}>
        {served.length > 0 && <Button icon={FolderInput} busy={busy === 'adopt'} onClick={() => void adopt()}>Manage it here</Button>}
      </NextStep>
    : keyMissing
      ? <NextStep note={p.key.kind === 'env' ? `Set ${p.key.name} in the environment ERZA starts with, then restart ERZA${storedKeys ? ', or store the key on this PC' : ''}.` : 'Store the key again.'}>
        {storedKeys && <Button icon={KeyRound} onClick={() => setKeyOpen(true)}>Store a key</Button>}
      </NextStep>
      : !p.local && !p.consentAt
        ? <NextStep note={`Lets ERZA send requests and your key to ${p.host}. Each category still says what it sends; nothing goes there before you agree.`}>
          <Button icon={ShieldCheck} busy={busy === 'consent'} onClick={() => void act('consent', '/consent')}>{WORDS.giveConsent}</Button>
        </NextStep>
        : p.health.state !== 'ok'
          ? <NextStep note={p.health.state === 'failed' ? <><span className="font-medium text-bad">It did not answer: </span>{p.health.detail}</> : 'Asks it once for the models it serves. Nothing of yours is sent.'}>
            <Button icon={FlaskConical} busy={busy === 'test'} onClick={() => void act('test', '/test')}>{tested ? WORDS.testAgain : WORDS.test}</Button>
          </NextStep>
          : free.length
            ? <NextStep note={<>{WORDS.useForNote} The job you pick sends its requests here from now on; its own card says what it sends.</>}>
              <label className="sr-only" htmlFor={`use-${p.id}`}>Category</label>
              <span className="text-body text-ink">{WORDS.useFor}</span>
              <select id={`use-${p.id}`} className={SELECT} value={chosen} onChange={(e) => setTarget(e.target.value as ModelCategory)}>
                {free.map((c) => <option key={c.category} value={c.category}>{CATEGORY_NAME[c.category]}</option>)}
              </select>
              <Button icon={ArrowRight} busy={busy === 'use'} disabled={!chosen} onClick={() => chosen && void run('use', () => onUse(chosen, p.id))}>Use it</Button>
            </NextStep>
            : <NextStep note={p.health.detail} />;

  return (
    <li id={providerAnchor(p.id)} hidden={hidden} className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <Bidi as="div" className="text-item font-semibold text-ink">{p.label}</Bidi>
          <p className="text-body text-muted">{plain}</p>
        </div>
        <StateCell size="sm" look={status} />
      </div>
      {error && <Notice tone="bad" title="That did not work">{error}</Notice>}
      {next}
      {keyed && !keyMissing && (
        <div className="flex flex-wrap items-center gap-2 text-note text-muted">
          <KeyRound aria-hidden className="size-4" /><span>Key: <span className="text-ink">{keyLook(p).label}</span></span>
          <Button tone="quiet" icon={KeyRound} aria-expanded={keyOpen} onClick={() => setKeyOpen(!keyOpen)}>{p.key.kind === 'stored' ? 'Replace key' : 'Store a key'}</Button>
        </div>
      )}
      {keyOpen && storedKeys && !p.implicit && <ProviderKeyForm provider={p} onChange={onChange} />}
      <Details>
        <Facts rows={[
          ['Speaks', PROTOCOL_LABEL[p.protocol]],
          ['Address', <span key="a" className="font-mono text-note [overflow-wrap:anywhere]">{p.baseUrl}</span>],
          ['Key', keyLook(p).label],
          ['Last test', `${p.health.at ? `${when(p.health.at)}: ` : ''}${p.health.detail}`],
          ['Consent', p.local ? 'Not needed: it runs on this computer' : p.consentAt ? `Given ${when(p.consentAt)} for ${p.host}` : 'Not given'],
          ['Models', p.models.length ? `${p.models.length} listed` : 'None listed yet'],
          ...(p.implicit === 'environment' ? [['Source', 'Set by an ACC_MODEL_* variable in .env or the startup environment'] as [string, ReactNode]] : []),
          ...(p.notes ? [['Notes', <Bidi key="n">{p.notes}</Bidi>] as [string, ReactNode]] : []),
        ]} />
        {!p.implicit && (
          <div className="flex flex-wrap gap-2">
            <Button tone="quiet" icon={Pencil} onClick={onEdit}>Edit</Button>
            {tested && !keyMissing && (p.local || p.consentAt) && <Button tone="quiet" icon={FlaskConical} busy={busy === 'test'} onClick={() => void act('test', '/test')}>{WORDS.testAgain}</Button>}
            {storedKeys && <Button tone="quiet" icon={KeyRound} aria-expanded={keyOpen} onClick={() => setKeyOpen(!keyOpen)}>{p.key.kind === 'stored' ? 'Stored key' : 'Store a key'}</Button>}
            {p.consentAt && <Button tone="quiet" icon={ShieldOff} busy={busy === 'revoke'} onClick={() => void act('revoke', '/revoke')}>{WORDS.withdrawConsent}</Button>}
            {docs && <a href={docs} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-box px-3 text-body font-medium text-muted hover:bg-sunk hover:text-ink"><ExternalLink aria-hidden className="size-4" />Docs</a>}
            <Button tone="danger" icon={Trash2} busy={busy === 'remove'} onClick={() => void act('remove', '', 'DELETE')}>Remove</Button>
          </div>
        )}
      </Details>
    </li>
  );
}
