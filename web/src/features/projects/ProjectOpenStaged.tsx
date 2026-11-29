import { useState } from 'react';
import type { ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice, cx } from '../../shared/ui.tsx';

// Turned on only on this computer, after a confirmation; turning it off needs none.
export function ProjectOpenStaged({ project, onChanged }: { project: ProjectListItem; onChanged: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = project.openStaged === true;
  const save = async (on: boolean) => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { openStaged: on } });
      setConfirm(false);
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="ps-open-staged" className="space-y-2">
      <h2 id="ps-open-staged" className="text-heading font-semibold">Open the next kit tasks by itself</h2>
      <div className="text-meta">
        <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={() => { if (on) void save(false); else setConfirm(true); }} className="flex min-h-[44px] items-center gap-2.5 font-medium disabled:opacity-60">
          <span aria-hidden className={cx('inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors', on ? 'bg-live' : 'bg-bubble-press')}>
            <span className={cx('size-3 rounded-full bg-paper transition-transform', on && 'translate-x-3')} />
          </span>
          Open a staged task once the tasks it needs are done
        </button>
        <span className="block text-muted">When a workflow loop looks for the next cards, a task waiting as CONTRACT.planned.md whose needs are all done is renamed to CONTRACT.md, checked with the kit and committed on your base branch. Only when the folder has no uncommitted changes and is not on a card branch. A draft task, which waits for your decision, is never opened. Off, you open them by hand.</span>
      </div>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {confirm && (
        <Notice tone="warn" title="Let ERZA commit to this project?">
          ERZA will make one commit on your base branch each time it opens tasks. It changes nothing but the file name, never a task’s contract.json, and reverts and tells you in the Inbox if the kit’s check fails. You can turn this off at any time.
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save(true)}>Turn on</Button><Button onClick={() => setConfirm(false)}>Keep off</Button></span>
        </Notice>
      )}
    </section>
  );
}
