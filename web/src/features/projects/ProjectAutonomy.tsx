import { useState } from 'react';
import type { ProjectAutonomy as Autonomy, ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';

const CHOICES: { value: Autonomy | null; label: string; text: string; confirm?: string }[] = [
  { value: null, label: 'Ask me', text: 'Agents ask before they change files or run commands, as the approval policy says.' },
  {
    value: 'auto', label: 'Automatic', text: 'Agents read, change files, run commands and use the network without asking; in unattended runs (workflow steps, schedules) only while sandboxed. Dangerous commands, unknown tools and questions still come to you. Everything is recorded in Activity.',
    confirm: 'Agents in this project will work without asking you, except for dangerous commands. Unattended runs (workflow steps, schedules) do so only while sandboxed, so they cannot write outside their copy or read ERZA’s keys.',
  },
  {
    value: 'bypass', label: 'Bypass while sandboxed', text: 'Stronger than Automatic. In sessions that run inside the sandbox, including workflow steps, approvals are turned off: ERZA cannot ask before a command runs, so dangerous commands run too, and are only recorded in Activity. ERZA still refuses what it never runs, protects its own files and keeps writes inside the project. Without the sandbox a session works as Automatic.',
    confirm: 'Sandboxed agents in this project will run with approvals off. ERZA cannot stop a dangerous command before it runs; it only records it. What it never runs is still refused, and the sandbox still keeps writes inside the project and ERZA’s keys out of reach. Sessions that are not sandboxed work as Automatic instead.',
  },
];

// Loosened only on this computer, after a confirmation; going back to asking needs neither.
export function ProjectAutonomy({ project, onChanged }: { project: ProjectListItem; onChanged: () => void }) {
  const [pending, setPending] = useState<Autonomy | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = project.autonomy ?? null;
  const save = async (value: Autonomy | null) => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { autonomy: value, ...(value ? { confirmDangerous: true } : {}) } });
      setPending(undefined);
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const asked = CHOICES.find((c) => c.value === pending);
  return (
    <section aria-labelledby="ps-autonomy" className="space-y-2">
      <h2 id="ps-autonomy" className="text-heading font-semibold">How agents work here</h2>
      <div role="radiogroup" aria-labelledby="ps-autonomy" className="space-y-2">
        {CHOICES.map((c) => (
          <label key={c.label} className="flex items-start gap-2.5 text-meta">
            <input type="radio" name="ps-autonomy" className="mt-0.5 size-4" checked={current === c.value} disabled={busy}
              onChange={() => { if (c.confirm) setPending(c.value); else void save(c.value); }} />
            <span className="min-w-0">
              <span className="block font-medium">{c.label}</span>
              <span className="block text-muted">{c.text}</span>
            </span>
          </label>
        ))}
      </div>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {asked?.confirm && (
        <Notice tone="warn" title={`Switch this project to ${asked.label}?`}>
          {asked.confirm} You can switch back to Ask me at any time.
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save(asked.value)}>Switch to {asked.label}</Button><Button onClick={() => setPending(undefined)}>Keep asking</Button></span>
        </Notice>
      )}
    </section>
  );
}
