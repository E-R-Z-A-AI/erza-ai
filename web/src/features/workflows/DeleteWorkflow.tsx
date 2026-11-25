import { useEffect, useState } from 'react';
import type { WorkflowRemovalPreview } from '../../../../contracts/workflows.ts';
import { api } from '../../shared/api.ts';
import { toast, toastError } from '../../shared/toast.tsx';
import { Button, Dialog, Notice } from '../../shared/ui.tsx';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function DeleteWorkflow({ workflow, onClose, onDeleted }: { workflow: { id: string; name: string } | null; onClose: () => void; onDeleted: () => void }) {
  const [facts, setFacts] = useState<WorkflowRemovalPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = workflow?.id;
  useEffect(() => {
    setFacts(null); setError(null);
    if (!id) return;
    let live = true;
    api<WorkflowRemovalPreview>(`/api/workflows/${encodeURIComponent(id)}/removal`).then((r) => { if (live) setFacts(r); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [id]);
  const remove = async () => {
    if (!workflow) return;
    setBusy(true);
    try {
      await api(`/api/workflows/${encodeURIComponent(workflow.id)}`, { method: 'DELETE' });
      toast({ title: `Deleted ${workflow.name}` });
      onDeleted();
    } catch (e) { toastError('Not deleted', e); onClose(); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!workflow} title={`Delete ${workflow?.name ?? ''}?`} onClose={onClose}
      actions={<><Button onClick={onClose}>Keep it</Button><Button tone="danger" data-confirm-delete busy={busy} disabled={!facts || facts.running > 0} onClick={() => void remove()}>Delete workflow</Button></>}>
      <p>
        This removes {workflow?.name} with its versions{facts ? ` and ${plural(facts.runs, 'run')}` : ''}, and the schedules that start it. It cannot be undone.
      </p>
      {facts && facts.running > 0 && <Notice tone="warn" title={`${plural(facts.running, 'run')} in progress`}>Cancel {facts.running === 1 ? 'it' : 'them'} first.</Notice>}
      {error && <Notice tone="bad" title="Could not check this workflow">{error}</Notice>}
    </Dialog>
  );
}
