import { useState } from 'react';
import type { ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';

// Changed only on this computer; turning it on asks first.
export function ProjectUnattendedWait({ project, onChanged }: { project: ProjectListItem; onChanged: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (on: boolean) => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { unattendedWait: on, ...(on ? { confirmDangerous: true } : {}) } });
      setConfirm(false);
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="ps-unattended-wait" className="space-y-2">
      <h2 id="ps-unattended-wait" className="text-heading font-semibold">Requests in unattended runs</h2>
      <label className="flex items-start gap-2.5 text-meta">
        <input type="checkbox" className="mt-0.5 size-4" checked={project.unattendedWait === true} disabled={busy} onChange={(e) => { if (e.target.checked) setConfirm(true); else void save(false); }} />
        <span className="min-w-0">
          <span className="block font-medium">Requests may wait for me</span>
          <span className="block text-muted">In a workflow run nobody started by hand, such as a schedule or a change, an agent's request waits in the Inbox and Telegram instead of being refused. Unanswered, the item stops as Blocked. Nothing is allowed without you.</span>
        </span>
      </label>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {confirm && (
        <Notice tone="warn" title="Let requests wait for you in this project?">
          Runs started by schedules or changes will ask you instead of refusing. Each request still needs your answer, and risky kinds from Telegram stay blocked unless you enabled them. You can turn this off at any time.
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save(true)}>Turn on</Button><Button onClick={() => setConfirm(false)}>Keep off</Button></span>
        </Notice>
      )}
    </section>
  );
}
