import { Download, FileUp, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { DEPLOYMENT_MODES, type DeliveryDeployment, type DeliveryOverview, type DeploymentDetail, type DeploymentMode } from '../../../../contracts/delivery.ts';
import { api } from '../../shared/api.ts';
import { Button, Dialog, INPUT, Notice, Pending } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const LABEL = 'flex flex-col gap-1 text-label font-medium text-faint';
const MODE_WORDS: Record<DeploymentMode, string> = { 'client-account': "In the client's account, run by you", client: 'Run by the client', hosted: 'Hosted by you' };

function Deployment({ d, client, onRemoved }: { d: DeliveryDeployment; client: string; onRemoved: () => void }) {
  const detail = useResource<DeploymentDetail>(`/api/delivery/deployments/${encodeURIComponent(d.id)}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const act = async (what: string, work: () => Promise<unknown>) => {
    setBusy(what); setFailure(null);
    try { await work(); await detail.reload(); } catch (e) { setFailure((e as Error).message); } finally { setBusy(null); }
  };
  const importFile = (file: File | undefined) => file && void act('feedback', async () => {
    const r = await fetch(`/api/delivery/deployments/${encodeURIComponent(d.id)}/feedback`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: await file.text() });
    if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `The import failed with ${r.status}.`);
  });
  const day = detail.data?.usage[0];
  const latest = detail.data?.feedback[0];
  return (
    <li className="space-y-2 rounded-[14px] border border-field p-3" data-deployment={d.audience}>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-item font-medium text-ink">{client}: {d.audience}</span>
        <span className="text-note text-muted">{MODE_WORDS[d.mode]} · <span className="bidi">{d.url}</span></span>
        <Button className="ms-auto" icon={Trash2} aria-label={`Remove ${d.audience}`} busy={busy === 'remove'} onClick={() => void act('remove', async () => { await api(`/api/delivery/deployments/${encodeURIComponent(d.id)}`, { method: 'DELETE' }); onRemoved(); })} />
      </div>
      {!detail.data && <Pending error={detail.error} failed="The deployment could not be read." onRetry={() => void detail.reload()} label="Loading the deployment" rows={1} />}
      {day ? (
        <p className="text-body text-ink">{day.day}, release {day.release}: {day.counts.messages} messages, {day.counts.answered} answered, {day.counts.notFound} not found, {Object.values(day.counts.guardRefused).reduce((n, x) => n + x, 0)} refused, {day.counts.thumbs.down} thumbs down{day.costUsd !== null ? `, about $${day.costUsd.toFixed(2)}` : ''}{day.counts.evals ? `, evals ${day.counts.evals.passed} of ${day.counts.evals.cases}` : ''}.</p>
      ) : detail.data && <p className="text-note text-muted">No usage read yet. The client turns it on with RUNNER_TELEMETRY=aggregate and a RUNNER_USAGE_TOKEN.</p>}
      <div className="flex flex-wrap items-end gap-2">
        {d.hasUsageToken ? <Button icon={Download} busy={busy === 'pull'} onClick={() => void act('pull', () => api(`/api/delivery/deployments/${encodeURIComponent(d.id)}/pull`, { method: 'POST' }))}>Read usage</Button> : (
          <label className={LABEL}>Usage token
            <span className="flex gap-2"><input className={INPUT} type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /><Button disabled={!token} busy={busy === 'token'} onClick={() => void act('token', async () => { await api(`/api/delivery/deployments/${encodeURIComponent(d.id)}/usage-token`, { method: 'PUT', body: { usageToken: token } }); setToken(''); onRemoved(); })}>Keep</Button></span>
          </label>
        )}
        <label className="inline-flex cursor-pointer items-center gap-2 text-body text-ink"><FileUp aria-hidden className="size-4" /> Import a feedback file
          <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </div>
      {latest && (
        <section className="space-y-1" aria-label="Latest feedback">
          <p className="text-note text-muted">Imported {latest.items.length} items. Nothing in the workflow changed; add the draft cases below to the export's eval cases once you have checked them.</p>
          {latest.missing.length > 0 && <><h4 className="text-label font-medium text-faint">Missing knowledge</h4><ul className="list-disc ps-5 text-body text-ink">{latest.missing.map((q) => <li key={q} className="bidi">{q}</li>)}</ul></>}
          {latest.drafts.length > 0 && <details><summary className="cursor-pointer text-body text-ink">{latest.drafts.length} draft eval cases (JSON)</summary><pre className="bidi max-h-48 overflow-auto whitespace-pre-wrap text-note text-ink">{JSON.stringify(latest.drafts, null, 2)}</pre></details>}
        </section>
      )}
      {failure && <Notice tone="bad" title="That did not work">{failure}</Notice>}
    </li>
  );
}

export function DeliveryDialog({ workflowId, open, onClose }: { workflowId: string; open: boolean; onClose: () => void }) {
  const overview = useResource<DeliveryOverview>(open ? '/api/delivery' : null);
  const [form, setForm] = useState({ client: '', newClient: '', audience: '', url: '', mode: 'client-account' as DeploymentMode, usageToken: '' });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const clients = overview.data?.clients ?? [];
  const mine = (overview.data?.deployments ?? []).filter((d) => d.workflowId === workflowId);
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const add = async () => {
    setBusy(true); setFailure(null);
    try {
      const clientId = form.client || (await api<{ id: string }>('/api/delivery/clients', { method: 'POST', body: { name: form.newClient } })).id;
      await api('/api/delivery/deployments', { method: 'POST', body: { clientId, workflowId, audience: form.audience, url: form.url, mode: form.mode, ...(form.usageToken ? { usageToken: form.usageToken } : {}) } });
      setForm({ ...form, newClient: '', audience: '', url: '', usageToken: '' });
      await overview.reload();
    } catch (e) { setFailure((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} title="Clients" onClose={onClose} wide>
      <div className="space-y-4" data-delivery>
        <p className="text-note text-muted">Where this workflow runs for a client. ERZA only reads counts from a deployment, and only when the client has turned that on; conversations stay with the client.</p>
        {!overview.data ? <Pending error={overview.error} failed="The clients could not be read." onRetry={() => void overview.reload()} label="Loading clients" rows={2} /> : (
          mine.length ? <ul className="space-y-3">{mine.map((d) => <Deployment key={d.id} d={d} client={clients.find((c) => c.id === d.clientId)?.name ?? ''} onRemoved={() => void overview.reload()} />)}</ul> : <p className="text-body text-muted">No deployments of this workflow yet.</p>
        )}
        <section className="space-y-2" aria-label="Add a deployment">
          <h3 className="text-label font-medium text-faint">Add a deployment</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={LABEL}>Client
              <select className={INPUT} value={form.client} onChange={(e) => set({ client: e.target.value })}><option value="">A new client</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            </label>
            {!form.client && <label className={LABEL}>New client's name<input className={INPUT} value={form.newClient} onChange={(e) => set({ newClient: e.target.value })} /></label>}
            <label className={LABEL}>Deployment name (the export's audience)<input className={INPUT} value={form.audience} placeholder="acme-support" onChange={(e) => set({ audience: e.target.value })} /></label>
            <label className={LABEL}>Address<input className={INPUT} value={form.url} placeholder="https://chat.example.com" onChange={(e) => set({ url: e.target.value })} /></label>
            <label className={LABEL}>Who runs it
              <select className={INPUT} value={form.mode} onChange={(e) => set({ mode: e.target.value as DeploymentMode })}>{DEPLOYMENT_MODES.map((m) => <option key={m} value={m}>{MODE_WORDS[m]}</option>)}</select>
            </label>
            <label className={LABEL}>Usage token (optional, kept in the vault)<input className={INPUT} type="password" autoComplete="off" value={form.usageToken} onChange={(e) => set({ usageToken: e.target.value })} /></label>
          </div>
          <Button icon={Plus} busy={busy} disabled={!form.audience || !form.url || (!form.client && !form.newClient.trim())} onClick={() => void add()}>Add</Button>
          {failure && <Notice tone="bad" title="Not added">{failure}</Notice>}
        </section>
      </div>
    </Dialog>
  );
}
