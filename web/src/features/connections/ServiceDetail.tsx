import { Copy, ExternalLink, LogIn, Plug, Trash2, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ConnectionView, ServiceView } from '../../../../contracts/connections.ts';
import { api, ApiError } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { BrandMark } from '../../shared/BrandMark.tsx';
import { Button, DetailHead, DetailPanel, Details, Facts, INPUT, NextStep, Notice, When, cx } from '../../shared/ui.tsx';
import { serviceLook, tokenLook } from './look.ts';
import { UsableIn } from './UsableIn.tsx';

interface Props {
  service: ServiceView; accounts: ConnectionView[]; redirectUri: string; onClose: () => void; onChanged: () => Promise<void>;
  onRemoved: () => Promise<void>; remove: (() => Promise<unknown>) | undefined;
}

const text = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));
const label = 'block text-meta font-medium text-faint';

function Account({ c, service, busy, act, onChanged }: { c: ConnectionView; service: ServiceView; busy: string | null; act: (key: string, run: () => Promise<unknown>) => Promise<void>; onChanged: () => Promise<void> }) {
  const [secret, setSecret] = useState('');
  const [verifyValue, setVerifyValue] = useState('');
  const look = tokenLook(c);
  return (
    <li className="space-y-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0"><span className="text-body font-semibold break-words">{c.name}</span> <span className={cx('text-meta', look.tone === 'ok' ? 'text-ok' : look.tone === 'warn' ? 'text-warn' : 'text-bad')}>{look.label}</span></div>
        <div className="flex gap-2">
          <Button icon={Zap} busy={busy === `test:${c.id}`} onClick={() => void act(`test:${c.id}`, async () => { const r = await api<{ ok: boolean; message: string }>(`/api/connections/${c.id}/test`, { method: 'POST' }); toast({ tone: r.ok ? 'ok' : 'bad', title: r.message }); })}>Test</Button>
          <Button tone="danger" icon={Trash2} busy={busy === `off:${c.id}`} onClick={() => void act(`off:${c.id}`, () => api(`/api/connections/${c.id}`, { method: 'DELETE' }))}>Disconnect</Button>
        </div>
      </div>
      {c.reason && <p className="text-note text-warn">{c.reason}</p>}
      <UsableIn c={c} onChanged={onChanged} />
      <Facts rows={[
        ...(Object.keys(c.settings).length ? [['Settings', Object.values(c.settings).join(', ')] as [string, string]] : []),
        ...(c.auth === 'oauth2' ? [['Allowed to', c.scopes.length ? <span className="font-mono text-note break-all">{c.scopes.join(' ')}</span> : 'the service\'s default access'] as [string, React.ReactNode]] : []),
        ...(c.expiresAt ? [['Token until', <When at={new Date(c.expiresAt).toISOString()} />] as [string, React.ReactNode]] : []),
        ['Connected', <When at={c.createdAt} />],
      ]} />
      {c.webhookPath && service.signingSecret && (
        <div className="space-y-1.5">
          <p className="text-note text-muted">To start workflows from {service.name}, give it this address on this computer (it must be reachable by the service): <code className="break-all font-mono text-ink">{c.webhookPath}</code></p>
          <label className={label}>{service.signingSecret.label} {c.hasSigningSecret ? '(saved; type to replace)' : '(not saved)'}
            <span className="mt-0.5 flex gap-2"><input type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} className={INPUT} />
              <Button disabled={!secret} busy={busy === `sign:${c.id}`} onClick={() => void act(`sign:${c.id}`, async () => { await api(`/api/connections/${c.id}/signing-secret`, { method: 'PUT', body: { value: secret } }); setSecret(''); })}>Save</Button></span>
          </label>
          <p className="text-meta text-faint">{service.signingSecret.help}</p>
          {service.verifyToken && (
            <label className={label}>{service.verifyToken.label} {c.hasVerifyToken ? '(saved; type to replace)' : '(not saved)'}
              <span className="mt-0.5 flex gap-2"><input type="password" autoComplete="new-password" value={verifyValue} onChange={(e) => setVerifyValue(e.target.value)} className={INPUT} />
                <Button disabled={!verifyValue} busy={busy === `verify:${c.id}`} onClick={() => void act(`verify:${c.id}`, async () => { await api(`/api/connections/${c.id}/verify-token`, { method: 'PUT', body: { value: verifyValue } }); setVerifyValue(''); })}>Save</Button></span>
            </label>
          )}
        </div>
      )}
    </li>
  );
}

export function ServiceDetail({ service, accounts, redirectUri, onClose, onChanged, onRemoved, remove }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [signing, setSigning] = useState('');
  const [verify, setVerify] = useState('');
  const [app, setApp] = useState({ clientId: '', clientSecret: '' });
  const [use, setUse] = useState<Set<string>>(() => new Set([...service.actions, ...service.triggers].map((x) => x.id)));
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    if (!waiting) return;
    const back = () => { void onChanged(); };
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [waiting, onChanged]);
  useEffect(() => { if (waiting && accounts.length) setWaiting(false); }, [waiting, accounts.length]);

  const act = async (key: string, run: () => Promise<unknown>) => {
    setBusy(key); setFailure(null);
    try { await run(); await onChanged(); } catch (e) { setFailure(text(e)); } finally { setBusy(null); }
  };
  const missing = service.settings.some((s) => !s.optional && !settings[s.key]?.trim());
  const body = { service: service.id, ...(name.trim() ? { name: name.trim() } : {}), settings };
  const oauth = service.auth === 'oauth2';
  const filled = service.credentials.every((f) => creds[f.key]?.trim());
  const all = [...service.actions, ...service.triggers];
  const asks = all.filter((x) => 'risky' in x && x.risky).length;

  const connect = () => act('connect', async () => {
    if (oauth) {
      const r = await api<{ url: string }>('/api/connections/sign-in', { method: 'POST', body: { ...body, use: [...use] } });
      window.open(r.url, '_blank', 'noopener');
      setWaiting(true);
    } else {
      await api('/api/connections', { method: 'POST', body: { ...body, credentials: creds, ...(signing ? { signingSecret: signing } : {}), ...(verify ? { verifyToken: verify } : {}) } });
      setCreds({}); setSigning(''); setVerify('');
    }
  });
  const saveApp = () => act('app', async () => { await api(`/api/connections/apps/${service.id}`, { method: 'PUT', body: app }); setApp({ clientId: '', clientSecret: '' }); });

  return (
    <DetailPanel label={`Service ${service.name}`} anchor={service.id} onClose={onClose}>
      <DetailHead title={<span className="inline-flex items-center gap-2"><BrandMark brand={service.brand} name={service.name} />{service.name}</span>} summary={service.summary ?? `${service.actions.length} actions`} look={serviceLook(accounts)}
        where={<a className="inline-flex items-center gap-1 underline" href={service.docs} target="_blank" rel="noreferrer">Its documentation<ExternalLink aria-hidden className="size-3" /></a>} />
      {failure && <Notice tone="bad" title="That did not work">{failure}</Notice>}

      {accounts.length > 0 && <ul aria-label="Connected accounts" className="divide-y divide-rule rounded-box border border-rule">{accounts.map((c) => <Account key={c.id} c={c} service={service} busy={busy} act={act} onChanged={onChanged} />)}</ul>}

      <section aria-label={accounts.length ? 'Connect another account' : 'Connect'} className="space-y-3">
        <h3 className="text-body font-semibold text-muted">{accounts.length ? 'Connect another account' : 'Connect'}</h3>
        {oauth && service.setup && (
          <Details label={service.appSet ? 'Your app with ' + service.name + ' (saved)' : 'Step 1: register ERZA as an app with ' + service.name} open={!service.appSet}>
            <ol className="list-decimal space-y-1.5 ps-5 text-note">{service.setup.steps.map((s) => <li key={s} className="break-words">{s}</li>)}</ol>
            <div className="flex flex-wrap items-center gap-2 rounded-box border border-rule px-3 py-2">
              <span className="text-meta text-faint">Redirect address</span>
              <code className="min-w-0 flex-1 break-all font-mono text-note text-ink">{redirectUri}</code>
              <Button icon={Copy} aria-label="Copy the redirect address" onClick={() => void navigator.clipboard?.writeText(redirectUri).then(() => toast({ title: 'Copied' }))}>Copy</Button>
            </div>
            <a className="inline-flex items-center gap-1 text-note underline" href={service.setup.console} target="_blank" rel="noreferrer">Open {service.name}'s developer page<ExternalLink aria-hidden className="size-3" /></a>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className={label}>Client ID<input value={app.clientId} onChange={(e) => setApp({ ...app, clientId: e.target.value })} autoComplete="off" spellCheck={false} className={cx('mt-0.5 font-mono', INPUT)} /></label>
              <label className={label}>Client secret<input type="password" value={app.clientSecret} onChange={(e) => setApp({ ...app, clientSecret: e.target.value })} autoComplete="new-password" className={cx('mt-0.5', INPUT)} /></label>
            </div>
            <Button icon={Plug} busy={busy === 'app'} disabled={!app.clientId.trim()} onClick={() => void saveApp()}>{service.appSet ? 'Replace the saved app' : 'Save the app'}</Button>
            <p className="text-meta text-faint">The id and secret are kept encrypted in ERZA's vault, and are never shown again.</p>
          </Details>
        )}

        <label className={label}>Name (optional)<input value={name} onChange={(e) => setName(e.target.value)} placeholder={service.name} className={cx('mt-0.5', INPUT)} /></label>
        {service.settings.map((s) => (
          <label key={s.key} className={label}>{s.label}{s.optional ? ' (optional)' : ''}<input value={settings[s.key] ?? ''} onChange={(e) => setSettings({ ...settings, [s.key]: e.target.value })} placeholder={s.example ?? ''} spellCheck={false} className={cx('mt-0.5', INPUT)} /></label>
        ))}
        {!oauth && service.credentials.map((f) => (
          <label key={f.key} className={label}>{f.label}<input type={f.secret ? 'password' : 'text'} autoComplete={f.secret ? 'new-password' : 'off'} value={creds[f.key] ?? ''} onChange={(e) => setCreds({ ...creds, [f.key]: e.target.value })} className={cx('mt-0.5', INPUT)} /></label>
        ))}
        {!oauth && service.signingSecret && (
          <label className={label}>{service.signingSecret.label} (optional, for triggers)<input type="password" autoComplete="new-password" value={signing} onChange={(e) => setSigning(e.target.value)} className={cx('mt-0.5', INPUT)} /></label>
        )}
        {!oauth && service.verifyToken && (
          <label className={label}>{service.verifyToken.label} (optional, for triggers)<input type="password" autoComplete="new-password" value={verify} onChange={(e) => setVerify(e.target.value)} className={cx('mt-0.5', INPUT)} /></label>
        )}
        {oauth && (
          <fieldset className="space-y-1">
            <legend className="text-meta font-medium text-faint">Allow ERZA to use (only what you tick is asked for)</legend>
            {all.map((x) => (
              <label key={x.id} className="flex items-start gap-2 text-note"><input type="checkbox" className="mt-0.5 size-4" checked={use.has(x.id)} onChange={(e) => setUse((u) => { const n = new Set(u); if (e.target.checked) n.add(x.id); else n.delete(x.id); return n; })} /><span>{x.title}</span></label>
            ))}
          </fieldset>
        )}
        <NextStep note={oauth ? (service.appSet ? 'Opens the sign-in page in your browser; come back to this tab when it says Connected.' : 'Save the app above first; the service needs it to sign you in.') : 'The key stays on this computer, encrypted for your Windows user, and is never shown again.'}>
          <Button tone="primary" icon={LogIn} busy={busy === 'connect'} disabled={(oauth && !service.appSet) || missing || (!oauth && !filled) || (oauth && use.size === 0)} onClick={() => void connect()}>Connect {service.name}</Button>
        </NextStep>
        {waiting && <p className="text-note text-muted" role="status">Waiting for you to finish in the other tab…</p>}
      </section>

      <section className="space-y-1.5">
        <h3 className="text-body font-semibold text-muted">What workflows can do <span className="font-normal text-faint">{all.length}</span></h3>
        {asks > 0 && <p className="text-meta text-faint">An action marked Asks first waits for your approval in the Inbox every time it would run.</p>}
        <ul className="divide-y divide-rule rounded-box border border-rule">
          {service.actions.map((a) => <li key={a.id} className="px-3 py-1.5"><div className="text-note font-semibold">{a.title}{a.risky && <span className="ms-2 text-meta font-medium text-warn">Asks first</span>}</div><div className="text-meta text-muted">{a.summary}</div></li>)}
          {service.triggers.map((t) => <li key={t.id} className="px-3 py-1.5"><div className="text-note font-semibold">Starts when: {t.title}</div><div className="text-meta text-muted">{t.summary} {t.kind === 'polling' ? 'Checked on an interval.' : 'Sent by the service to a signed address.'}</div></li>)}
        </ul>
      </section>

      <Details>
        <Facts rows={[['Reaches', <span className="font-mono text-note break-all">{service.hosts.join(', ')}</span>], ['Sign-in', { oauth2: 'Browser sign-in (OAuth)', api_key: 'API key', bearer: 'Access token', basic: 'Username and password', aws_sigv4: 'Access key and secret (signed requests)', none: 'None' }[service.auth]]]} />
        {remove && <Button tone="danger" icon={Trash2} onClick={() => void remove().then(onRemoved, (e) => setFailure(text(e)))}>Remove this imported service</Button>}
      </Details>
    </DetailPanel>
  );
}
