import { FlaskConical, FolderPlus, Plus } from 'lucide-react';
import { useId, useState } from 'react';
import type { SampleState, WorkspaceResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Button, INPUT, Notice, cx } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import type { ScreenProps } from './screen.ts';

// The same project routes the Projects screen uses, in setup's two languages; the folder browser and kind choice stay on Projects.
export function ProjectScreen({ w, projects, reloadProjects, goTo }: Pick<ScreenProps, 'w' | 'projects' | 'reloadProjects' | 'goTo'>) {
  const uid = useId();
  const workspace = useResource<WorkspaceResponse>('/api/workspace').data ?? null;
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const own = projects.filter((p) => !p.sample);
  const where = workspace?.projectsHome ?? '';

  const run = async (what: string, work: () => Promise<unknown>) => {
    setBusy(what); setError(null);
    try { await work(); await reloadProjects(); goTo('safety'); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const add = (what: string, body: Record<string, string>) => run(what, () => api('/api/projects', { method: 'POST', body }));

  return (
    <div className="space-y-5">
      <p className="max-w-[60ch] text-body text-muted">{w.project.sub}</p>
      {own.length > 0 && <Notice tone="ok" title={w.project.have(own[0].name)} />}

      <form aria-labelledby={`${uid}-folder`} className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (path.trim()) void add('folder', { path: path.trim() }); }}>
        <h3 id={`${uid}-folder`} className="text-item font-semibold">{w.project.useFolder}</h3>
        <label htmlFor={`${uid}-path`} className="block text-note font-medium text-muted">{w.project.folderPath}</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input id={`${uid}-path`} value={path} onChange={(e) => setPath(e.target.value)} placeholder={w.project.folderExample} spellCheck={false} dir="ltr" aria-describedby={`${uid}-trust`}
            className={cx(INPUT, 'h-10! min-w-0 font-mono sm:flex-1')} />
          <Button type="submit" size="lg" icon={FolderPlus} busy={busy === 'folder'} disabled={!path.trim()}>{w.project.register}</Button>
        </div>
        <p id={`${uid}-trust`} className="text-note text-muted">{w.project.folderHint}</p>
      </form>

      <form aria-labelledby={`${uid}-general`} className="space-y-2 border-t border-rule pt-5" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void add('general', { name: name.trim(), description: '', goals: '' }); }}>
        <h3 id={`${uid}-general`} className="text-item font-semibold">{w.project.general}</h3>
        <label htmlFor={`${uid}-name`} className="block text-note font-medium text-muted">{w.project.name}</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} dir="auto" aria-describedby={`${uid}-where`} className={cx(INPUT, 'bidi h-10! min-w-0 sm:flex-1')} />
          <Button type="submit" size="lg" icon={Plus} busy={busy === 'general'} disabled={!name.trim()}>{w.project.create}</Button>
        </div>
        {where && <p id={`${uid}-where`} className="text-note text-muted">{w.project.generalHint} <bdi dir="ltr" className="font-mono">{where}</bdi></p>}
      </form>

      <div className="flex flex-wrap items-center gap-3 border-t border-rule pt-5">
        <Button icon={FlaskConical} busy={busy === 'sample'} onClick={() => void run('sample', () => api<SampleState>('/api/sample', { method: 'POST', body: {} }))}>{w.project.sample}</Button>
        <span className="min-w-0 flex-1 text-note text-muted">{w.project.sampleHint}</span>
      </div>
      {error && <Notice tone="bad" title={w.failed}><span dir="auto">{error}</span></Notice>}
    </div>
  );
}
