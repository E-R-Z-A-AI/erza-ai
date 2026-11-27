import { useEffect, useState } from 'react';
import type { ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { viaHeaders } from './via.ts';

export function RunUnreadable({ project, onChanged, via }: { project: ProjectListItem; onChanged: () => void; via?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean | null>(null);
  useEffect(() => setSaving(null), [project.runUnreadable]);
  const on = saving ?? (confirm || project.runUnreadable === true);
  const name = `unreadable-${project.id}`;
  const save = async (value: boolean) => {
    setBusy(true); setError(null); setSaving(value);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { runUnreadable: value, confirmDangerous: value }, headers: viaHeaders(via) });
      setConfirm(false);
      onChanged();
    } catch (e) { setError((e as Error).message); setSaving(null); } finally { setBusy(false); }
  };
  return (
    <fieldset className="space-y-1.5 border-t border-rule pt-2 text-meta">
      <legend className="font-medium">Commands ERZA cannot read</legend>
      <p className="text-muted">Such as inline code or a command built when it runs. Unattended runs always refuse them. You can change this any time. It does nothing under Codex full access.</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <label className="flex items-center gap-1.5"><input type="radio" name={name} className="size-4" checked={!on} disabled={busy} onChange={() => { setConfirm(false); if (project.runUnreadable === true) void save(false); }} />Refuse (recommended)</label>
        <label className="flex items-center gap-1.5"><input type="radio" name={name} className="size-4" checked={on} disabled={busy} onChange={() => setConfirm(true)} />Run in bypass mode</label>
      </div>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {confirm && (
        <Notice tone="warn" title="Run unreadable commands in bypass mode?">
          Nothing can show what these commands do before they run. Each one is logged in Activity by its fingerprint, and never-allowed commands are still refused.
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save(true)}>Run them in bypass mode</Button><Button onClick={() => setConfirm(false)}>Keep refusing</Button></span>
        </Notice>
      )}
    </fieldset>
  );
}
