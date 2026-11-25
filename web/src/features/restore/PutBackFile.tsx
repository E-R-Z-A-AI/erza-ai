import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import type { RestoreActionResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { when } from '../../shared/format.ts';
import { Button, Notice } from '../../shared/ui.tsx';

// One file back as it was at a restore point, after the person confirms. byAgent: false when the change counts as
// the person's own, which then is lost. shown: what the server gave for the change the person is looking at.
export function PutBackFile({ projectId, pointId, pointAt, path, shown, byAgent, onDone }: {
  projectId: string; pointId: string; pointAt: string; path: string; shown: string; byAgent: boolean; onDone: (result: { tone: 'ok' | 'bad'; text: string }) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api<RestoreActionResponse>(`/api/projects/${projectId}/restore-points/${pointId}/restore`, { method: 'POST', body: { include: 'all', confirm: true, count: 1, path, shown } });
      onDone({ tone: 'ok', text: r.message });
    } catch (e) { onDone({ tone: 'bad', text: (e as Error).message }); }
    finally { setBusy(false); setAsking(false); }
  };
  if (!asking) return <Button icon={RotateCcw} onClick={() => setAsking(true)}>Put back this file</Button>;
  return (
    <Notice tone="warn" title={`Put back ${path}?`}
      action={<div className="flex gap-2"><Button tone="danger" busy={busy} onClick={() => void go()}>Put back 1 file</Button><Button tone="quiet" onClick={() => setAsking(false)}>Cancel</Button></div>}>
      It becomes as it was {when(pointAt)}{byAgent ? '.' : '; it counts as your own change, and that change is lost.'} The present state is saved as a restore point first, so this can be undone.
    </Notice>
  );
}
