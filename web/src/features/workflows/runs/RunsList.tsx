import { useCallback, useEffect, useState } from 'react';
import type { RunTrigger, WorkflowRunListItem, WorkflowRunsResponse } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { exactly, when } from '../../../shared/format.ts';
import { settings } from '../../../shared/settings.ts';
import { TONE_TEXT, type Tone } from '../../../shared/status.ts';
import { Button, Notice, cx } from '../../../shared/ui.tsx';
import { dollars, seconds } from '../runView.ts';

const LOOK: Record<string, { label: string; tone: Tone }> = {
  finished: { label: 'Finished', tone: 'ok' }, failed: { label: 'Failed', tone: 'bad' }, cancelled: { label: 'Cancelled', tone: 'neutral' },
  waiting: { label: 'Waiting', tone: 'warn' }, running: { label: 'Running', tone: 'live' }, pending: { label: 'Starting', tone: 'live' },
};
const TRIGGER: Record<RunTrigger, string> = { manual: 'By hand', webhook: 'Webhook', schedule: 'Schedule', 'sub-workflow': 'Another workflow', event: 'An event', form: 'A form' };

// This workflow's own runs, newest first, a page at a time; one picked is shown on the canvas.
export function RunsList({ workflowId, openId, changes, onOpen }: { workflowId: string; openId: string | null; changes: number; onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<WorkflowRunListItem[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);

  const load = useCallback(async (cursor: string | null) => {
    setError(null);
    const query = new URLSearchParams({ limit: String(settings.builderRunsPage), ...(cursor ? { cursor } : {}) });
    try {
      const page = await api<WorkflowRunsResponse>(`/api/workflows/${encodeURIComponent(workflowId)}/runs?${query}`);
      setRows((was) => (cursor && was ? [...was, ...page.runs] : page.runs));
      setNext(page.nextCursor);
    } catch (e) { setError((e as Error).message); }
  }, [workflowId]);
  useEffect(() => { void load(null); }, [load, changes]);

  if (error) return <Notice tone="bad" title="Runs did not load" onRetry={() => void load(null)}>{error}</Notice>;
  if (!rows) return <p role="status" className="text-note text-muted">Loading runs…</p>;
  if (rows.length === 0) return <p className="text-body text-muted">No runs yet. Run the test, or wait for a webhook or schedule.</p>;
  return (
    <div className="space-y-2">
      <ul aria-label="Runs of this workflow" className="space-y-1">
        {rows.map((r) => {
          const look = LOOK[r.status] ?? { label: r.status, tone: 'neutral' as Tone };
          const took = r.finishedAt ? seconds(new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime()) : null;
          return (
            <li key={r.id}>
              <button type="button" data-run={r.id} aria-pressed={openId === r.id} onClick={() => onOpen(r.id)}
                className={cx('grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-3 rounded-box border px-2.5 py-1.5 text-start text-note hover:bg-sunk', openId === r.id ? 'border-live' : 'border-rule')}>
                <span className={cx('font-medium', TONE_TEXT[look.tone])}>{look.label}</span>
                <span className="min-w-0 truncate text-muted">{TRIGGER[r.trigger]}{r.versionNumber ? ` · v${r.versionNumber}` : ''}</span>
                <span className="text-end tabular-nums text-muted">{r.costUsd === null ? '' : dollars(r.costUsd)}</span>
                <span className="col-span-3 text-faint" title={exactly(r.startedAt)}>{when(r.startedAt)}{took ? ` · took ${took}` : ''}</span>
                {r.status === 'failed' && r.failure && <span className="col-span-3 line-clamp-2 break-words text-bad" title={r.failure}>{r.failure}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {next && <Button busy={more} onClick={() => { setMore(true); void load(next).finally(() => setMore(false)); }}>Show older runs</Button>}
    </div>
  );
}
