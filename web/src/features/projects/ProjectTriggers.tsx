import { useState } from 'react';
import type { ProjectListItem, ProjectTriggers as Triggers } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';

type Kind = keyof Triggers;
const KINDS: { kind: Kind; label: string; hint: string; warn: string }[] = [
  { kind: 'webhooks', label: 'Take webhooks', hint: 'Workflows of this project may start from an HTTP call: signed, with a token, or from a connected service.', warn: 'Anyone who holds the secret or token can then start runs of the published webhook workflows here, without you there.' },
  { kind: 'minuteSchedules', label: 'Allow schedules every few minutes', hint: 'Schedules of this project may run every few minutes. Each schedule still starts off until you turn it on.', warn: 'Frequent unattended runs spend more and act more often, within the daily spend limit.' },
  { kind: 'changes', label: 'Let workflows start by themselves here', hint: 'A card you add or move, or a file that changes, may start this project\'s published workflows and schedules.', warn: 'A file an agent or another tool changes also starts them, without you there.' },
];

// Forms and cron schedules need no opt-in; these three do. Turning one on asks first and works only on this computer.
export function ProjectTriggers({ project, onChanged }: { project: ProjectListItem; onChanged: () => void }) {
  const [confirm, setConfirm] = useState<Kind | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (kind: Kind, on: boolean) => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { triggers: { [kind]: on }, ...(on ? { confirmDangerous: true } : {}) } });
      setConfirm(null);
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const asked = KINDS.find((k) => k.kind === confirm);
  return (
    <section aria-labelledby="ps-triggers" className="space-y-2">
      <h2 id="ps-triggers" className="text-heading font-semibold">Triggers</h2>
      <p className="text-meta text-muted">Forms and cron schedules work in every project. These start runs without you there, so each project turns them on itself. Every run still follows this project's approvals, unattended rules and spend limits.</p>
      {KINDS.map(({ kind, label, hint }) => (
        <label key={kind} className="flex items-start gap-2.5 text-meta">
          <input type="checkbox" className="mt-0.5 size-4" checked={project.triggers?.[kind] === true} disabled={busy} onChange={(e) => { if (e.target.checked) setConfirm(kind); else void save(kind, false); }} />
          <span className="min-w-0"><span className="block font-medium">{label}</span><span className="block text-muted">{hint}</span></span>
        </label>
      ))}
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {asked && (
        <Notice tone="warn" title={`${asked.label} in this project?`}>
          {asked.warn} Published workflows and schedules here that use it start working at once. You can turn this off at any time.
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save(asked.kind, true)}>Turn on</Button><Button onClick={() => setConfirm(null)}>Keep off</Button></span>
        </Notice>
      )}
    </section>
  );
}
