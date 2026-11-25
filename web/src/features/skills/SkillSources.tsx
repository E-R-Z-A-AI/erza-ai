import { ChevronRight, FolderPlus, FolderSearch, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { SkillSourcesResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, Details, INPUT, Notice, PathText, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { FolderPicker } from '../projects/index.ts';

export function SkillSources({ onChanged, open }: { onChanged: () => void; open?: boolean }) {
  const sources = useResource<SkillSourcesResponse>('/api/skills/sources');
  const [path, setPath] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (key: string, call: () => Promise<unknown>) => {
    setBusy(key); setError(null);
    try { await call(); await sources.reload(); onChanged(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  };
  const add = (dir: string) => run('add', async () => { await api('/api/skills/sources', { method: 'POST', body: { path: dir } }); setPath(''); setBrowsing(false); });

  return (
    <details open={open} className="group surface rounded-panel px-4 py-3">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-body font-medium select-none [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-4 text-faint transition-transform group-open:rotate-90 rtl:-scale-x-100" />
        Skill folders{sources.data ? ` (${sources.data.sources.length})` : ''}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="max-w-[90ch] text-note text-muted">A skill folder holds one folder per skill. Folders you add here are scanned with the standard ones; adding one only lists what is in it and changes nothing there.</p>
        <Details className="border-0 pt-0">
          <p className="text-meta text-muted">Each skill subfolder must contain a <code>SKILL.md</code> file. Extra roots can also be set in your startup settings.<code className="block">Setting: ACC_SKILL_ROOTS</code></p>
        </Details>
        {sources.data && (
          <ul className="divide-y divide-rule rounded-box border border-rule">
            {sources.data.sources.map((s) => (
              <li key={s.path} className="flex items-center gap-3 px-3 py-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-2"><PathText path={s.path} />{!s.exists && <span className="shrink-0 text-meta text-warn">not found</span>}</div>
                {s.configured
                  ? <span className="shrink-0 text-meta text-faint" title="Set by environment configuration">from environment</span>
                  : <Button tone="quiet" icon={Trash2} busy={busy === s.path} aria-label={`Remove ${s.path}`} onClick={() => void run(s.path, () => api(`/api/skills/sources?path=${encodeURIComponent(s.path)}`, { method: 'DELETE' }))}>Remove</Button>}
              </li>
            ))}
          </ul>
        )}
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (path.trim()) void add(path); }}>
          <label htmlFor="skill-folder" className="sr-only">Skill folder path</label>
          <input id="skill-folder" value={path} onChange={(e) => setPath(e.target.value)} placeholder="Absolute path of a folder that holds skills" spellCheck={false} dir="auto" className={cx('bidi h-9 min-w-0 shrink-0 font-mono placeholder:font-sans sm:flex-1', INPUT)} />
          <Button icon={FolderSearch} aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}>Browse</Button>
          <Button type="submit" tone="primary" icon={FolderPlus} busy={busy === 'add'} disabled={!path.trim()}>Add folder</Button>
        </form>
        {browsing && <FolderPicker start={path} onPick={(picked) => void add(picked)} onClose={() => setBrowsing(false)} />}
        {error && <Notice tone="bad" title="Skill folders">{error}</Notice>}
      </div>
    </details>
  );
}
