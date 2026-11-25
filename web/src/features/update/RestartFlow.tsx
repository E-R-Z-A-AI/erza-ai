import { CheckCircle2, CircleDashed, Loader2, XCircle } from 'lucide-react';
import type { UpdateKind, UpdateStep } from '../../../../contracts/api.ts';
import type { StateLook } from '../../shared/status.ts';
import { Button, Dialog, Notice, PathText, StateText } from '../../shared/ui.tsx';
import type { useRestart } from './useRestart.ts';

const STEP: Record<UpdateStep['state'], StateLook> = {
  waiting: { label: 'Waiting', tone: 'neutral', icon: CircleDashed },
  running: { label: 'Now', tone: 'live', icon: Loader2, spin: true },
  done: { label: 'Done', tone: 'ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bad', icon: XCircle },
};

// The steps as the bridge reports them, then the wait for the new bridge, or what went wrong and where it is written.
// Shown where it was started: only reports the run of its own kind.
export function RestartFlow({ restart, kind: what }: { restart: ReturnType<typeof useRestart>; kind: UpdateKind }) {
  const { phase, progress, error, asking } = restart;
  if (restart.kind !== what) return null;
  return (
    <>
      {progress && phase !== 'idle' && (
        <div className="space-y-3" aria-live="polite">
          <ol className="space-y-2">
            {progress.steps.map((s) => (
              <li key={s.id} className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-x-3 text-body">
                <StateText look={STEP[s.state]} />
                <span className="min-w-0">
                  <span className={s.state === 'waiting' ? 'text-muted' : 'text-ink'}>{s.label}</span>
                  {s.detail && s.state !== 'failed' && <span className="block break-words text-meta text-muted">{s.detail}</span>}
                </span>
              </li>
            ))}
          </ol>
          {phase === 'waiting' && (
            <p className="flex items-center gap-2 text-body text-ink">
              <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-live" />
              ERZA is stopping and starting again. This page loads again by itself once it answers.
            </p>
          )}
        </div>
      )}
      {phase === 'failed' && error && (
        <Notice tone="bad" title={`The ${what} stopped; the running ERZA was left as it is`} action={<Button tone="quiet" onClick={restart.dismiss}>Close</Button>}>
          <pre className="mt-1 max-h-48 overflow-auto font-mono text-note break-words whitespace-pre-wrap">{error}</pre>
          {progress && <span className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 text-meta text-muted">Every step is written to <PathText path={progress.logFile} /></span>}
        </Notice>
      )}
      {phase === 'gone' && progress && (
        <Notice tone="bad" title={`ERZA did not answer again within ${Math.round(progress.restartTimeoutMs / 1000)} seconds`}>
          <p>It may still be starting. If it does not come back, start it by hand with <kbd className="rounded-cell border border-rule-strong bg-paper px-1.5">npm start</kbd> in the ERZA folder.</p>
          <span className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 text-meta text-muted">What happened: <PathText path={progress.logFile} /></span>
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-meta text-muted">Its output: <PathText path={progress.outputFile} /></span>
        </Notice>
      )}
      <Dialog open={asking !== null} title={what === 'update' ? 'Cancel running chats and update?' : 'Cancel running chats and restart?'} onClose={restart.dismiss}
        actions={(
          <>
            <Button onClick={restart.dismiss}>Keep them running</Button>
            <Button tone="danger" onClick={() => asking && void restart.start(asking.kind, true)}>Cancel them and {what}</Button>
          </>
        )}>
        {asking && (
          <>
            <p className="text-ink">{asking.why.replace(/ Stop (it|them) first.*$/, '')}</p>
            <p>ERZA stops while it {what === 'update' ? 'updates' : 'restarts'}, so these chats are cancelled and an approval that waits is denied.</p>
          </>
        )}
      </Dialog>
    </>
  );
}
