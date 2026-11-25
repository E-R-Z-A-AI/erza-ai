import { FolderSearch, Save } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../shared/api.ts';
import { Button, INPUT, Notice, cx } from '../../shared/ui.tsx';
import { FolderPicker } from './FolderPicker.tsx';

// Points a project at the folder it lives in now. The project keeps its id, so its sessions and history stay with it.
export function ProjectFolder({ projectId, name, path, onSaved, onCancel }: { projectId: string; name: string; path: string; onSaved: () => void; onCancel?: () => void }) {
  const [value, setValue] = useState(path);
  const [browsing, setBrowsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try { await api(`/api/projects/${encodeURIComponent(projectId)}`, { method: 'PATCH', body: { path: value } }); onSaved(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (value.trim()) void save(); }}>
      <label className="block text-note font-medium text-muted">{`Folder of ${name}`}
        <input value={value} onChange={(e) => setValue(e.target.value)} dir="ltr" className={cx('mt-0.5 font-mono', INPUT)} />
      </label>
      {browsing && <FolderPicker start={value} onPick={(picked) => { setValue(picked); setBrowsing(false); }} onClose={() => setBrowsing(false)} />}
      {error && <Notice tone="bad" title="The folder was not changed">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" tone="primary" icon={Save} busy={busy} disabled={!value.trim() || value.trim() === path}>Use this folder</Button>
        <Button icon={FolderSearch} aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}>Browse</Button>
        {onCancel && <Button tone="quiet" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}
