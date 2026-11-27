import { useState } from 'react';
import type { ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';

// Turned on only on this computer, after a confirmation; turning it off needs none.
export function ProjectHostChecks({ project, onChanged }: { project: ProjectListItem; onChanged: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (on: boolean) => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { hostChecks: on, ...(on ? { confirmDangerous: true } : {}) } });
      setConfirm(false);
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="ps-host-checks" className="space-y-2">
      <h2 id="ps-host-checks" className="text-heading font-semibold">Check finished cards on this computer</h2>
      <label className="flex items-start gap-2.5 text-meta">
        <input type="checkbox" className="mt-0.5 size-4" checked={project.hostChecks === true} disabled={busy} onChange={(e) => { if (e.target.checked) setConfirm(true); else void save(false); }} />
        <span className="min-w-0">
          <span className="block font-medium">Run each card’s acceptance commands here</span>
          <span className="block text-muted">Agents work in a sandbox where tests that need Docker cannot run. With this on, a workflow loop runs each merged card’s committed acceptance commands on this computer: a pass sends the card to In review, a failure sends it back to To do with the output. Off, the card only says its commands were not run here.</span>
        </span>
      </label>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {confirm && (
        <Notice tone="warn" title="Run this project’s tests on this computer?">
          The project’s own tests and the code the agents wrote will run on this computer, outside the sandbox, with your user’s access. Only the commands in each task’s committed contract run; a card whose agents changed its contract is blocked instead. You can turn this off at any time.
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save(true)}>Turn on</Button><Button onClick={() => setConfirm(false)}>Keep off</Button></span>
        </Notice>
      )}
    </section>
  );
}
