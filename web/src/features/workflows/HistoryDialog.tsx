import { useState } from 'react';
import type { ManifestView } from '../../../../contracts/permissions.ts';
import type { WorkflowVersion } from '../../../../contracts/workflows.ts';
import { api } from '../../shared/api.ts';
import { exactly } from '../../shared/format.ts';
import { Button, Dialog, Notice, Pending } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { ApproveDialog, type PendingApproval } from './publish/ApproveDialog.tsx';
import { actorWords, manifestLines } from './publish/manifestWords.ts';
import { useManifestNames } from './publish/useManifestNames.ts';

type Version = Omit<WorkflowVersion, 'definition'>;

export function HistoryDialog({ workflowId, open, current, canChange, onClose, onRolledBack }: {
  workflowId: string; open: boolean; current: string | null; canChange: boolean; onClose: () => void; onRolledBack: () => void;
}) {
  const { data, error, reload } = useResource<{ versions: Version[] }>(open ? `/api/workflows/${encodeURIComponent(workflowId)}/versions` : null);
  const nameOf = useManifestNames(open);
  const [failure, setFailure] = useState<string | null>(null);
  const [approval, setApproval] = useState<PendingApproval | null>(null);
  const [shown, setShown] = useState<{ id: string; lines: string[] } | null>(null);
  const base = `/api/workflows/${encodeURIComponent(workflowId)}`;
  const back = async (v: Version) => {
    setFailure(null);
    try { await api(`${base}/rollback`, { method: 'POST', body: { versionId: v.id } }); onRolledBack(); await reload(); } catch (e) {
      if ((e as { code?: string }).code !== 'manifest-approval-required') { setFailure((e as Error).message); return; }
      const m = await api<ManifestView>(`${base}/versions/${v.id}/manifest`);
      setApproval({ workflowId, versionId: v.id, number: v.number, hash: m.hash, lines: manifestLines(m.manifest, nameOf) });
    }
  };
  const reach = async (id: string) => {
    if (shown?.id === id) { setShown(null); return; }
    try { setShown({ id, lines: manifestLines((await api<ManifestView>(`${base}/versions/${id}/manifest`)).manifest, nameOf) }); } catch (e) { setFailure((e as Error).message); }
  };
  return (
    <Dialog open={open} title="History" onClose={onClose} actions={<Button onClick={onClose}>Close</Button>}>
      {failure && <Notice tone="bad" title="Not changed">{failure}</Notice>}
      {!data ? <Pending error={error} failed="History did not load" onRetry={() => void reload()} label="Loading history…" shape="rows" rows={2} />
        : data.versions.length === 0 ? <p>Nothing has been published yet.</p> : (
          <ul className="space-y-2">
            {data.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 text-body text-ink">
                <span>Version {v.number}{v.id === current ? ' (live)' : ''}<span className="block text-note text-muted">{exactly(v.publishedAt)} by {actorWords(v.publishedBy)}</span></span>
                <span className="flex flex-wrap gap-2">
                  <Button onClick={() => void reach(v.id)}>{shown?.id === v.id ? 'Hide what it can reach' : 'What it can reach'}</Button>
                  {canChange && v.id !== current && <Button onClick={() => void back(v)}>Make this the live version</Button>}
                </span>
                {shown?.id === v.id && <div className="basis-full text-note text-muted">{shown.lines.length ? <ul className="list-disc space-y-0.5 pl-5">{shown.lines.map((l) => <li key={l}>{l}</li>)}</ul> : 'Nothing beyond ERZA itself.'}</div>}
              </li>
            ))}
          </ul>
        )}
      <ApproveDialog pending={approval} onClose={() => setApproval(null)} onApproved={() => { setApproval(null); onRolledBack(); void reload(); }} />
    </Dialog>
  );
}
