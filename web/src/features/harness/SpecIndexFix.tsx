import { ListPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { HarnessSpec, Operation } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { settings } from '../../shared/settings.ts';
import { Button, Notice } from '../../shared/ui.tsx';

export const missingIndexRows = (specs: HarnessSpec[]) => specs.filter((s) => s.number && (!s.listed || !s.indexed)).length;

export function SpecIndexFix({ projectId, missing, onDone }: { projectId: string; missing: number; onDone: () => void | Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [run, setRun] = useState<Operation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = run?.status === 'running';

  useEffect(() => {
    if (!busy || !run) return;
    const timer = setInterval(async () => {
      try {
        const next = (await api<{ operation: Operation }>(`/api/operations/${run.id}`)).operation;
        setRun(next);
        if (next.status !== 'running') await onDone();
      } catch (e) { setError((e as Error).message); }
    }, settings.operationPollMs);
    return () => clearInterval(timer);
  }, [busy, run, onDone]);

  const start = async () => {
    setError(null);
    try {
      setRun((await api<{ operation: Operation }>(`/api/projects/${projectId}/operations`, { method: 'POST', body: { op: 'sync-spec-index', confirm: true } })).operation);
      setConfirming(false);
    } catch (e) { setError((e as Error).message); }
  };

  if (error) return <Notice tone="bad" title="That did not work">{error}</Notice>;
  if (run && !busy) return <Notice tone={run.status === 'passed' ? 'ok' : 'bad'} title={run.status === 'passed' ? 'Index rows added' : 'The index rows were not added'}>{run.message}</Notice>;
  if (!missing) return null;
  const rows = `${missing} ${missing === 1 ? 'spec has' : 'specs have'} no row in the specs README or SPEC-INDEX.`;
  return confirming ? (
    <Notice tone="warn" title="Confirm" action={<div className="flex gap-2"><Button tone="primary" busy={busy} onClick={() => void start()}>Add the rows</Button><Button tone="quiet" onClick={() => setConfirming(false)}>Back</Button></div>}>
      Writes rows in .agents/specs/README.md and SPEC-INDEX.md. Each says status unknown until you fill it in. Nothing is committed.
    </Notice>
  ) : (
    <Notice tone="warn" title="Some specs are not in the index" action={<Button icon={ListPlus} busy={busy} onClick={() => setConfirming(true)}>Add the missing index rows…</Button>}>{rows}</Notice>
  );
}
