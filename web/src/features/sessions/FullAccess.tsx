import { useState } from 'react';
import type { ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { viaHeaders } from './via.ts';

// Codex full access is offered in a project only after this, and never to a scheduled run.
export function FullAccess({ project, onChanged, via }: { project: ProjectListItem; onChanged: () => void; via?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (value: boolean) => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { fullAccess: value, confirmDangerous: value }, headers: viaHeaders(via) });
      setConfirm(false);
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-1.5 border-t border-rule pt-2">
      <label className="flex items-start gap-2.5 text-meta">
        <input type="checkbox" className="mt-0.5 size-4" checked={project.fullAccess === true} disabled={busy} onChange={(e) => { if (e.target.checked) setConfirm(true); else void save(false); }} />
        <span className="min-w-0">
          <span className="block font-medium">Allow Codex full access in this project</span>
          <span className="block text-muted">Off: Codex runs only inside its sandbox here. Scheduled runs never get full access.</span>
        </span>
      </label>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {confirm && (
        <Notice tone="warn" title="Allow Codex full access?">
          With no sandbox and no approvals, Codex can run any command and change any file on this computer. You still confirm it each time you start such a chat.
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save(true)}>Allow full access</Button><Button onClick={() => setConfirm(false)}>Keep it off</Button></span>
        </Notice>
      )}
    </div>
  );
}
