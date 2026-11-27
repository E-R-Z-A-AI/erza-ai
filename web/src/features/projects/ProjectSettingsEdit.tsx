import { useState } from 'react';
import { ApiError, api } from '../../shared/api.ts';
import { Button, Dialog, INPUT } from '../../shared/ui.tsx';
import { toastError } from '../../shared/toast.tsx';

interface Props { projectId: string; rowId: string; shown: string; onDone: () => void }

const send = (projectId: string, rowId: string, body: Record<string, unknown>) => (rowId === 'board.review' ? api(`/api/projects/${projectId}`, { method: 'PATCH', body: { agile: body } }) : api(`/api/projects/${projectId}/limits`, { method: 'PUT', body }));

export function ProjectSettingsEdit({ projectId, rowId, shown, onDone }: Props) {
  const [text, setText] = useState(rowId === 'spend.budget' ? shown.replace(/[^0-9.]/g, '') : rowId === 'board.review' ? shown : rowId === 'spend.models' ? (shown === 'Any model' ? '' : shown) : '');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (body: Record<string, unknown>) => {
    setBusy(true);
    try { await send(projectId, rowId, body); setConfirm(null); onDone(); } catch (e) {
      if (e instanceof ApiError && e.status === 409) setConfirm(e.message); else toastError('Could not save', e);
    } finally { setBusy(false); }
  };

  const budget = rowId === 'spend.budget';
  const review = rowId === 'board.review';
  const body = () => (review ? { reviewLimit: Number(text) } : budget ? { monthlyUsdCap: Number(text) } : { allowedModels: text.split(',').map((m) => m.trim()).filter(Boolean) });
  const valid = review ? /^\d+$/.test(text.trim()) : budget ? Number(text) > 0 : text.trim().length > 0;
  return (
    <form className="flex flex-wrap items-end gap-2 py-2" onSubmit={(e) => { e.preventDefault(); if (valid) void save(body()); }}>
      <label className="grid gap-1 text-meta text-muted">
        {review ? 'Cards waiting for review, at most' : budget ? 'Dollars a month' : 'Model names, separated by commas'}
        <input className={`${INPUT} sm:w-72`} inputMode={review ? 'numeric' : budget ? 'decimal' : 'text'} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Button tone="primary" busy={busy} disabled={!valid} type="submit">Save</Button>
      <Button onClick={onDone}>Cancel</Button>
      <Dialog open={confirm !== null} title="Let this project spend more?" onClose={() => setConfirm(null)}
        actions={<><Button onClick={() => setConfirm(null)}>Keep my default</Button><Button tone="primary" busy={busy} onClick={() => void save({ ...body(), confirmLoosen: true })}>Confirm</Button></>}>
        <p>{confirm}</p>
        <p>The change is recorded in Activity.</p>
      </Dialog>
    </form>
  );
}
