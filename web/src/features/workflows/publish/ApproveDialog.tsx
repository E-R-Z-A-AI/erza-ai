import { useState } from 'react';
import { api } from '../../../shared/api.ts';
import { Button, Dialog, Notice } from '../../../shared/ui.tsx';

export interface PendingApproval { workflowId: string; versionId: string; number: number; hash: string; lines: string[]; asksThreeWayOff?: boolean }

export function ApproveDialog({ pending, onClose, onApproved }: { pending: PendingApproval | null; onClose: () => void; onApproved: () => void }) {
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState(false);
  const approve = async () => {
    if (!pending) return;
    setBusy(true); setFailure(null);
    try {
      await api(`/api/workflows/${encodeURIComponent(pending.workflowId)}/versions/${pending.versionId}/approve`, { method: 'POST', body: { manifestHash: pending.hash, ...(pending.asksThreeWayOff && off ? { threeWayOff: true } : {}) } });
      onApproved();
    } catch (e) { setFailure((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={pending !== null} title={`Version ${pending?.number ?? ''} ${pending && pending.number > 1 ? 'reaches more than before' : 'needs your approval'}`} onClose={onClose} actions={<><Button onClick={onClose}>Not now</Button><Button tone="safe" busy={busy} onClick={() => void approve()}>Approve and make it live</Button></>}>
      <div data-dialog="manifest-approval" className="space-y-3">
        <p className="text-body text-ink">The version is saved but not live. The last approved version keeps running until you approve this one.</p>
        {pending?.lines.length ? <ul className="list-disc space-y-1 pl-5 text-body text-ink">{pending.lines.map((l) => <li key={l}>{l}</li>)}</ul> : null}
        {pending?.asksThreeWayOff && (
          <label className="flex items-start gap-2 text-body text-ink">
            <input type="checkbox" checked={off} onChange={(e) => setOff(e.target.checked)} className="mt-1" />
            <span>Turn off the check that asks you before this workflow sends data out after reading text from outside. Leave it on unless you trust every source.</span>
          </label>
        )}
        {failure && <Notice tone="bad" title="Not approved">{failure}</Notice>}
      </div>
    </Dialog>
  );
}
