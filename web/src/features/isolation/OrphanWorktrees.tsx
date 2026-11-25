import { AlertTriangle, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { OrphansResponse, OrphanWorktree } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import type { StateLook } from '../../shared/status.ts';
import { Bay, Button, Notice, PathText, StateCell, Strip } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const ORPHAN: StateLook = { label: 'Orphaned', tone: 'warn', icon: AlertTriangle, hint: 'A separate copy ERZA made that nothing will clean up' };

// refresh: read again whenever it changes, such as after a project was removed.
export function OrphanWorktrees({ refresh }: { refresh?: unknown }) {
  const { data, error, reload } = useResource<OrphansResponse>('/api/isolation/orphans');
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => { void reload(); }, [refresh, reload]);

  const remove = async (o: OrphanWorktree) => {
    setBusy(o.path); setFailure(null); setDone(null);
    try { setDone((await api<{ message: string }>('/api/isolation/orphans/remove', { method: 'POST', body: { path: o.path } })).message); await reload(); }
    catch (e) { setFailure((e as Error).message); }
    finally { setBusy(null); }
  };

  if (error) return <Notice tone="warn" title="Orphaned separate copies could not be listed">{error}</Notice>;
  if (!data?.orphans.length) return done ? <Notice tone="ok" title="Copy removed">{done}</Notice> : null;
  return (
    <div className="space-y-2">
      <Bay title="Orphaned separate copies" count={data.orphans.length}>
        {data.orphans.map((o) => (
          <Strip key={o.path} label={`Orphaned copy ${o.path}`} state={<StateCell look={ORPHAN} size="sm" />}
            actions={<Button tone="quiet" icon={Trash2} busy={busy === o.path} disabled={!!busy} onClick={() => void remove(o)}>Remove copy</Button>}>
            <div className="min-w-0 flex-1 px-3 py-1.5">
              <div className="flex min-w-0"><PathText path={o.path} /></div>
              <div className="text-meta text-muted">{o.reason}{o.branch ? <> · branch <code className="break-all">{o.branch}</code></> : null}</div>
            </div>
          </Strip>
        ))}
      </Bay>
      {failure && <Notice tone="bad" title="The copy was not removed">{failure}</Notice>}
      {done && <Notice tone="ok" title="Copy removed">{done}</Notice>}
      <p className="text-note text-muted">Removing a copy keeps its branch. git refuses a copy that still holds changes; nothing is forced or deleted automatically.</p>
    </div>
  );
}
