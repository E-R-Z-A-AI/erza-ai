import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { StreamCloseResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';

export function CloseStream({ projectId, id, onClosed }: { projectId: string; id: string; onClosed: (message: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<StreamCloseResponse>(`/api/projects/${projectId}/harness/streams/${encodeURIComponent(id)}/close`, { method: 'POST', body: { confirm: true } });
      onClosed(r.message);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };

  return (
    <div className="space-y-2">
      {error && <Notice tone="bad" title="It was not closed">{error}</Notice>}
      {confirming ? (
        <Notice tone="warn" title={`Close ${id}?`} action={<div className="flex gap-2"><Button tone="primary" busy={busy} onClick={() => void close()}>Close the stream</Button><Button tone="quiet" onClick={() => setConfirming(false)}>Back</Button></div>}>
          Deletes .agents/handoff/{id}.md with the kit's own close command. Git keeps its history. The deletion is not committed for you.
        </Notice>
      ) : <Button icon={Trash2} onClick={() => setConfirming(true)}>Close this stream…</Button>}
    </div>
  );
}
