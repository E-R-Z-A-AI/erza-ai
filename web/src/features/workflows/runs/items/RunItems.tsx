import { useState } from 'react';
import type { RunItem, RunItemStatus } from '../../../../../../contracts/workflows.ts';
import { TONE_TEXT, type Tone } from '../../../../shared/status.ts';
import { Bidi, Button, Notice } from '../../../../shared/ui.tsx';
import { dollars } from '../../runView.ts';
import { useRunItems } from './useRunItems.ts';

const RETRYABLE: readonly RunItemStatus[] = ['failed', 'blocked', 'cancelled'];

const SAY: Record<RunItemStatus, { word: string; tone: Tone }> = {
  done: { word: 'Done', tone: 'ok' }, failed: { word: 'Failed', tone: 'bad' }, cancelled: { word: 'Cancelled', tone: 'neutral' },
  blocked: { word: 'Blocked', tone: 'warn' }, skipped: { word: 'Skipped', tone: 'neutral' }, running: { word: 'Running', tone: 'live' },
};

// One row per item of a loop; Cancel stops that item's run only, the others go on; Retry starts a failed one again while the run is open.
export function RunItems({ runId, nodeId, live }: { runId: string; nodeId: string; live: boolean }) {
  const { items, hasMore, error, more, cancel, retry } = useRunItems(runId, nodeId, live);
  const [busy, setBusy] = useState<number | null>(null);
  if (error && !items) return <Notice tone="bad" title="The items did not load">{error}</Notice>;
  if (!items) return <p role="status" className="text-note text-muted">Loading the items…</p>;
  if (!items.length) return <p className="text-note text-muted">No items yet.</p>;
  const act = (i: RunItem, how: (i: RunItem) => Promise<unknown>) => { setBusy(i.index); void how(i).finally(() => setBusy(null)); };
  return (
    <section aria-label="Items" data-run-items={nodeId} className="space-y-1">
      <div className="overflow-x-auto">
        <table className="w-full text-note">
          <caption className="sr-only">Items of the loop</caption>
          <thead className="text-start text-label text-faint"><tr><th scope="col" className="py-1 pe-2 text-start font-medium">Item</th><th scope="col" className="px-2 text-start font-medium">State</th><th scope="col" className="px-2 text-end font-medium">Cost</th><th scope="col" className="ps-2"><span className="sr-only">Action</span></th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.index} data-item={i.index} data-item-status={i.status} className="border-t border-rule align-top">
                <td className="max-w-[12rem] py-1.5 pe-2 sm:max-w-none"><Bidi className="break-words">{i.label ?? `Item ${i.index + 1}`}</Bidi>{i.error && <span className="block text-meta text-bad break-words">{i.error}</span>}</td>
                <td className={`px-2 py-1.5 font-medium ${TONE_TEXT[SAY[i.status]?.tone ?? 'neutral']}`}>{SAY[i.status]?.word ?? i.status}</td>
                <td className="px-2 py-1.5 text-end tabular-nums text-muted">{i.costUsd === null ? '' : dollars(i.costUsd)}</td>
                <td className="ps-2 text-end">{i.status === 'running' && i.runId && <Button tone="quiet" busy={busy === i.index} aria-label={`Cancel ${i.label ?? `item ${i.index + 1}`}`} onClick={() => act(i, cancel)}>Cancel</Button>}{live && RETRYABLE.includes(i.status) && <Button tone="quiet" busy={busy === i.index} aria-label={`Retry ${i.label ?? `item ${i.index + 1}`}`} onClick={() => act(i, retry)}>Retry</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hasMore && <Button tone="quiet" onClick={more}>Show more items</Button>}
      {error && <p className="text-meta text-bad">{error}</p>}
    </section>
  );
}
