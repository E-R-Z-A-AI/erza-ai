import { ArrowRight } from 'lucide-react';
import type { ScheduleRun } from '../../../../contracts/api.ts';
import { duration } from '../../shared/format.ts';
import { lookOf } from '../../shared/status.ts';
import { Bidi, StateText, When } from '../../shared/ui.tsx';
import { OUTCOME } from './look.ts';

export function RunHistory({ runs, onOpen }: { runs: ScheduleRun[]; onOpen: (sessionId: string) => void }) {
  if (!runs.length) return <p className="text-body text-muted">No run yet.</p>;
  return (
    <ol aria-label="Run history" className="space-y-3">
      {runs.map((r) => (
        <li key={`${r.startedAt}-${r.outcome}`} className="space-y-1 border-b border-rule pb-3 last:border-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-faint">
            <StateText look={lookOf(OUTCOME, r.outcome)} />
            <When at={r.startedAt} />
            {r.sessionId && <span>{duration(new Date(r.endedAt).getTime() - new Date(r.startedAt).getTime())}</span>}
            {r.costUsd !== undefined && <span>${r.costUsd.toFixed(2)}</span>}
            {r.sessionId && (
              <button type="button" className="inline-flex items-center gap-1 text-live hover:underline" onClick={() => onOpen(r.sessionId!)}>
                Open chat<ArrowRight aria-hidden className="size-3.5" />
              </button>
            )}
          </div>
          {r.event && <p className="text-meta text-muted">Started by the event {r.event}</p>}
          {r.retry && <p className="text-meta text-muted">Retried after {r.retry.reason}: {r.retry.attempt} of {r.retry.of}</p>}
          {r.summary && <Bidi as="p" className="text-note break-words whitespace-pre-wrap text-ink">{r.summary}</Bidi>}
          {r.retryAt && <p className="text-meta text-muted">Trying again at {new Date(r.retryAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}; this does not count as a failure yet.</p>}
        </li>
      ))}
    </ol>
  );
}
