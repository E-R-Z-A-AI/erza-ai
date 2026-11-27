import { useState } from 'react';
import type { ProjectListItem } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Notice } from '../../shared/ui.tsx';
import { viaHeaders } from './via.ts';

export function TrustedScripts({ project, onChanged, via }: { project: ProjectListItem; onChanged: () => void; via?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (value: boolean) => {
    setBusy(true); setError(null);
    try {
      await api(`/api/projects/${project.id}`, { method: 'PATCH', body: { trustedScripts: value, confirmDangerous: value }, headers: viaHeaders(via) });
      setConfirm(false);
      onChanged();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-1.5 border-t border-rule pt-2">
      <label className="flex items-start gap-2.5 text-meta">
        <input type="checkbox" className="mt-0.5 size-4" checked={project.trustedScripts === true} disabled={busy} onChange={(e) => { if (e.target.checked) setConfirm(true); else void save(false); }} />
        <span className="min-w-0">
          <span className="block font-medium">Trust agent scripts in this project</span>
          <span className="block text-muted">Only when Shell is set to Allow and log: a command that runs a script it wrote in the same command no longer asks when the script's text reads clean. Each is logged in Activity. Inline Python or Node code, scripts that cannot be read, and commands built at run time still ask. Deleting outside the project, secret files, git push, protected paths, unknown hosts and unattended runs still refuse or ask.</span>
        </span>
      </label>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      {confirm && (
        <Notice tone="warn" title="Trust agent scripts in this project?">
          A script an agent writes can do more than the command that starts it shows. ERZA reads the script text first and asks when it shells out, deletes or hides what it does; the never-allowed list is still refused. You can turn this off at any time.
          <span className="mt-2 flex flex-wrap gap-2"><Button tone="danger" busy={busy} onClick={() => void save(true)}>Trust agent scripts</Button><Button onClick={() => setConfirm(false)}>Keep asking</Button></span>
        </Notice>
      )}
    </div>
  );
}
