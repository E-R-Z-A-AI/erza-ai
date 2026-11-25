import { useState } from 'react';
import type { LadderReport } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { toast } from '../../shared/toast.tsx';
import { Button } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const KIND = 'doc-draft';

export function ladderSummary(report: LadderReport): string {
  const rungs = report.rungs.filter((r) => r.kind === KIND && r.attempts > 0);
  if (!rungs.length) return 'No drafts attempted yet.';
  return rungs.map((r) => {
    const cost = r.costPerAccepted === null ? '' : `, about ${r.costPerAccepted.toFixed(2)} USD each (reserved, not billed)`;
    return `${r.rung}: ${r.accepted} of ${r.attempts} attempts offered${cost}`;
  }).join('; ');
}

// Which rung drafts doc changes and how often each was accepted; the paid rung is switched on here, once per kind.
export function LadderLine() {
  const { data, reload } = useResource<LadderReport>('/api/ladder');
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const toggle = async (method: 'POST' | 'DELETE') => {
    setBusy(true);
    try { await api(`/api/ladder/approvals/${KIND}`, { method }); void reload(); } catch (e) { toast({ title: 'That did not work', detail: (e as Error).message }); } finally { setBusy(false); }
  };
  const approved = data.api.approved[KIND];
  return (
    <div className="flex flex-wrap items-center gap-2 text-meta text-faint">
      <span>Drafts so far ({data.order[KIND].join(' → ')}). {ladderSummary(data)}</span>
      {data.order[KIND].includes('api') && data.api.ready && (approved
        ? <Button disabled={busy} onClick={() => void toggle('DELETE')}>Stop paid drafts</Button>
        : <Button disabled={busy} onClick={() => void toggle('POST')}>Allow paid drafts at {data.api.host}</Button>)}
    </div>
  );
}
