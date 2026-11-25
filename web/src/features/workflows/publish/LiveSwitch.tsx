import { useState } from 'react';
import type { WorkflowSummary } from '../../../../../contracts/workflows.ts';
import { api } from '../../../shared/api.ts';
import { toastError } from '../../../shared/toast.tsx';
import { cx } from '../../../shared/ui.tsx';

// Switches a published workflow on or off: off, its webhook refuses calls and its schedules skip their runs.
export function LiveSwitch({ workflowId, live, published, canChange, onChanged }: { workflowId: string; live: boolean; published: boolean; canChange: boolean; onChanged: (w: WorkflowSummary) => void }) {
  const [busy, setBusy] = useState(false);
  const on = live && published;
  const flip = async () => {
    setBusy(true);
    try {
      const r = await api<{ workflow: WorkflowSummary }>(`/api/workflows/${encodeURIComponent(workflowId)}/${on ? 'deactivate' : 'activate'}`, { method: 'POST', body: {} });
      onChanged(r.workflow);
    } catch (e) { toastError(on ? 'Not switched off' : 'Not switched on', e); } finally { setBusy(false); }
  };
  const why = !published ? 'Publish a version first; only a published workflow can be live.' : on ? 'Live: webhooks and schedules start it. Switch off to stop them.' : 'Off: webhooks refuse calls and schedules skip their runs.';
  return (
    <button type="button" role="switch" aria-checked={on} aria-label="Live" data-live={on} title={why} disabled={!canChange || !published || busy} onClick={() => void flip()}
      className="inline-flex h-8 items-center gap-2 rounded-box border border-rule-strong bg-paper px-2.5 text-body font-medium text-ink disabled:cursor-not-allowed disabled:text-faint">
      <span aria-hidden className={cx('relative h-4 w-7 rounded-full transition-colors', on ? 'bg-ok' : 'bg-rule-strong')}>
        <span className={cx('absolute top-0.5 size-3 rounded-full bg-paper shadow-card transition-[inset-inline-start]', on ? 'start-3.5' : 'start-0.5')} />
      </span>
      Live
    </button>
  );
}
