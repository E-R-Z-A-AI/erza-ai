import { Download, FolderOutput } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { WorkflowExportResponse } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { settingNamesIn, withoutSettingNames } from '../../../shared/format.ts';
import { Button, Details, Dialog, INPUT, Notice, Pending } from '../../../shared/ui.tsx';
import { ChatDeliveryFields, chatBody, NO_CHAT, type ChatChoices } from './ChatDeliveryFields.tsx';
import { useExportSummary } from './useExportSummary.ts';

export interface VersionChoice { id: string; number: number }

const List = ({ title, none, items }: { title: string; none: string; items: string[] }) => (!none && items.length === 0 ? null : (
  <section className="space-y-1">
    <h3 className="text-label font-medium text-faint">{title}</h3>
    {items.length === 0 ? <p className="text-note text-muted">{none}</p> : <ul className="space-y-0.5 text-body text-ink">{items.map((x) => <li key={x}>{x}</li>)}</ul>}
  </section>
));

async function saveAs(url: string, fallback: string, body?: object): Promise<void> {
  const r = await fetch(url, { credentials: 'same-origin', ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `The export failed with ${r.status}.`);
  const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? fallback;
  const href = URL.createObjectURL(await r.blob());
  const a = Object.assign(document.createElement('a'), { href, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

export function ExportDialog({ workflowId, name, versions, current, open, onClose }: { workflowId: string; name: string; versions: VersionChoice[]; current: string | null; open: boolean; onClose: () => void }) {
  const [version, setVersion] = useState<string>('');
  const [busy, setBusy] = useState<'zip' | 'folder' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [folder, setFolder] = useState<{ path: string; keyId: string; publicKey: string } | null>(null);
  const [audience, setAudience] = useState('default');
  const [chat, setChat] = useState<ChatChoices>(NO_CHAT);
  const [isChat, setIsChat] = useState(false);
  useEffect(() => { if (open) { setVersion(current ?? versions[0]?.id ?? ''); setFailure(null); setFolder(null); setChat(NO_CHAT); setIsChat(false); } }, [open, current, versions]);
  const base = `/api/workflows/${encodeURIComponent(workflowId)}`;
  const body = useMemo(() => ({ versionId: version, audience, ...(isChat ? chatBody(chat) : {}) }), [version, audience, isChat, chat]);
  const summary = useExportSummary(open && version ? `${base}/export-preview` : null, body);
  const s = summary.summary;
  useEffect(() => { if (s) setIsChat(s.chat !== null); }, [s]);
  const stuck = s?.chat?.problems.length ? withoutSettingNames(s.chat.problems.join(' ')) : null;
  const blocked = summary.refused;

  const download = async () => {
    setBusy('zip'); setFailure(null);
    try { await saveAs(`${base}/export.zip`, 'workflow.zip', body); } catch (e) { setFailure((e as Error).message); } finally { setBusy(null); }
  };
  const toFolder = async () => {
    setBusy('folder'); setFailure(null);
    try { const done = await api<WorkflowExportResponse>(`${base}/export`, { method: 'POST', body }); setFolder({ path: done.path, keyId: done.summary.keyId ?? '', publicKey: done.publicKey }); summary.reload(); } catch (e) { setFailure((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <Dialog open={open} wide title={`Export “${name}”`} onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      {versions.length === 0 ? <Notice tone="warn" title="Nothing to export yet">Publish a version first. An export is always a published version.</Notice> : (
        <div className="space-y-4">
          <label className="flex flex-col gap-1 text-label font-medium text-faint">Version
            <select className="h-9 rounded-box border border-field bg-paper px-2.5 text-body text-ink" value={version} onChange={(e) => { setVersion(e.target.value); setFolder(null); }}>
              {versions.map((v) => <option key={v.id} value={v.id}>Version {v.number}{v.id === current ? ' (live)' : ''}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-label font-medium text-faint">Deployment name
            <input className={INPUT} value={audience} onChange={(e) => { setAudience(e.target.value); setFolder(null); }} placeholder="acme-support" />
          </label>
          {blocked ? <Notice tone="warn" title="This workflow cannot be exported for a client">{blocked}</Notice> : !s ? <Pending error={summary.error} failed="The summary did not load" onRetry={() => void summary.reload()} label="Reading what the export holds…" shape="rows" rows={2} /> : (
            <div className="space-y-3" data-export-summary>
              <p className="text-body text-ink">{s.steps.length} {s.steps.length === 1 ? 'step' : 'steps'}, a standalone runner{s.evals.included ? `, and ${s.evals.cases} eval ${s.evals.cases === 1 ? 'case' : 'cases'}` : ''}.</p>
              <List title="The client must supply" none="Nothing: no secret or setting is needed." items={[...s.secrets.map((x) => `Secret ${x.name}, used by ${x.usedBy.join(', ')}`), ...s.env.map((x) => `Setting ${x.name}`)]} />
              <List title="It will call these hosts" none="No outside host." items={s.hosts} />
              <List title="Not included" none="" items={s.notIncluded} />
              <p className="text-note text-muted">Release {s.release} for {s.audience}. {s.keyId ? `Signed by key ${s.keyId}.` : 'A signing key is made on the first export.'}</p>
              {s.deploy.files ? <p className="text-note text-muted">Docker files are included.</p> : s.deploy.note && (
                <div>
                  <p className="text-note text-muted">{withoutSettingNames(s.deploy.note)}</p>
                  {settingNamesIn(s.deploy.note).length > 0 && <Details className="mt-1 border-0 pt-0"><p className="font-mono text-note text-muted break-words">{settingNamesIn(s.deploy.note).join(', ')}</p></Details>}
                </div>
              )}
              {s.chat && <ChatDeliveryFields chat={s.chat} value={chat} onChange={(v) => { setChat(v); setFolder(null); }} />}
            </div>
          )}
          {failure && <Notice tone="bad" title="Not exported">{failure}</Notice>}
          {folder && <Notice tone="ok" title="Exported to a folder"><p>{folder.path}</p><p className="mt-1">Give the client this public key by another channel, as <code>RUNNER_TRUSTED_KEYS</code> (key {folder.keyId}):</p><p className="mt-1 break-all font-mono text-note" data-public-key>{folder.publicKey}</p></Notice>}
          <div className="flex flex-wrap gap-2">
            <Button tone="primary" icon={Download} busy={busy === 'zip'} disabled={!s || busy !== null || !!stuck} title={blocked ?? stuck ?? undefined} aria-description={blocked ?? stuck ?? undefined} onClick={() => void download()}>Download zip</Button>
            <Button icon={FolderOutput} busy={busy === 'folder'} disabled={!s || busy !== null || !!stuck} title={blocked ?? stuck ?? undefined} aria-description={blocked ?? stuck ?? undefined} onClick={() => void toFolder()}>Export to folder</Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
