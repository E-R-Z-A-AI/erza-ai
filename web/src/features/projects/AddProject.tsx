import { ArrowRight, FolderPlus, FolderSearch, Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { ProjectKind, WorkspaceResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { chooseAddProject, chosenAddProject, type AddProjectMode } from '../../shared/draft.ts';
import { toast } from '../../shared/toast.tsx';
import { Button, Details, INPUT, Notice, Tabs, TEXTAREA, cx } from '../../shared/ui.tsx';
import { FolderPicker } from './FolderPicker.tsx';
import { foundLine } from './foundLine.ts';
import { useInspection } from './inspection.ts';

const MODES: { value: AddProjectMode; label: string }[] = [{ value: 'register', label: 'Use a folder I already have' }, { value: 'create', label: 'Start a new project' }];
const NEXT: Record<ProjectKind, string> = { software: 'Next: start a chat from Chats, or look over the Overview.', general: 'Next: say what it is about on its Overview, then start a chat.' };

interface Props { workspace: WorkspaceResponse | null; onChanged: () => Promise<void>; onOpen: (id: string) => void; onClose?: () => void; autoFocus?: boolean }

export function AddProject({ workspace, onChanged, onOpen, onClose, autoFocus }: Props) {
  const uid = useId();
  const root = useRef<HTMLElement>(null);
  // After the dialog has opened: a field focused while it is still closed keeps no focus.
  useEffect(() => {
    if (!autoFocus) return;
    const frame = requestAnimationFrame(() => root.current?.querySelector('input')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);
  const [mode, setMode] = useState<AddProjectMode>(chosenAddProject);
  const [path, setPath] = useState('');
  const [kind, setKind] = useState<ProjectKind | null>(null);
  const [draft, setDraft] = useState({ name: '', description: '', goals: '' });
  // null until the owner changes it, so the saved default shows and is not sent back as a new choice.
  const [home, setHome] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inspection = useInspection(mode === 'register' ? path : '');
  const found = inspection.state === 'found' ? inspection.found : null;
  const location = home ?? workspace?.projectsHome ?? '';

  const choose = (next: AddProjectMode) => { setMode(next); chooseAddProject(next); setBrowsing(false); setError(null); };
  const add = async (body: Record<string, string>) => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ project: { id: string; name: string; kind: ProjectKind }; existing: boolean }>('/api/projects', { method: 'POST', body });
      await onChanged();
      toast(r.existing ? { title: `${r.project.name} was already added`, detail: 'Opened it for you.' } : { title: `Added ${r.project.name}`, detail: NEXT[r.project.kind] });
      onOpen(r.project.id);
      onClose?.();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <section ref={root} aria-labelledby={`${uid}-title`} className="surface space-y-4 rounded-panel p-4">
      <div className="space-y-2">
        <h2 id={`${uid}-title`} className={cx('text-heading font-semibold', onClose && 'sr-only')}>Add a project</h2>
        <Tabs label="How to add the project" value={mode} onChange={choose} tabs={MODES} wrap />
      </div>

      {mode === 'register' ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (found?.registered) { onOpen(found.registered.id); onClose?.(); } else if (path.trim()) void add({ path, ...(kind ? { kind } : {}) }); }}>
          <label htmlFor={`${uid}-path`} className="block text-meta font-medium text-faint">Folder path</label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input id={`${uid}-path`} value={path} onChange={(e) => { setPath(e.target.value); setKind(null); }} placeholder="Folder path, for example D:\work\my-project" spellCheck={false} dir="auto" aria-describedby={`${uid}-found`}
              className={cx('bidi h-9 min-w-0 shrink-0 font-mono placeholder:font-sans sm:flex-1', INPUT)} />
            <Button icon={FolderSearch} aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}>Browse</Button>
            {found?.registered
              ? <Button type="submit" tone="primary" icon={ArrowRight}>Open {found.registered.name}</Button>
              : <Button type="submit" tone="primary" icon={FolderPlus} busy={busy} disabled={!path.trim()}>Add project</Button>}
          </div>
          {browsing && <FolderPicker start={path} onPick={(picked) => { setPath(picked); setKind(null); setBrowsing(false); }} onClose={() => setBrowsing(false)} />}
          <div id={`${uid}-found`} role="status" className="min-h-5 text-note">
            {inspection.state === 'checking' && <span className="text-faint">Looking at the folder…</span>}
            {inspection.state === 'refused' && <span className="text-bad">{inspection.reason}</span>}
            {found?.registered && <span className="text-muted">This folder is already added as {found.registered.name}.</span>}
            {found && !found.registered && <span className="text-muted">{foundLine(found)}</span>}
          </div>
          {found && !found.registered && (
            <label className="block text-meta font-medium text-faint">Kind
              <select value={kind ?? found.kind} onChange={(e) => setKind(e.target.value as ProjectKind)} className={cx('mt-0.5 h-9', INPUT)}>
                <option value="software">Software: a code repository</option>
                <option value="general">General: research, planning or writing</option>
              </select>
            </label>
          )}
          <p className="max-w-[90ch] text-note text-muted">Add only folders you trust. A folder with git is opened as a software project: opening it runs git and, when the Agent Harness Kit is installed, its own scripts with your permissions. Adding a folder changes nothing inside it.</p>
          <Details className="border-0 pt-0">
            <p className="text-meta text-muted">When the Agent Harness Kit is installed in a repository, ERZA runs <code>.claude/scripts/workflow/workflow.ps1</code> with your permissions to read status and run checks.</p>
          </Details>
          {error && <Notice tone="bad" title="Could not add project">{error}</Notice>}
          {onClose && <Button tone="quiet" onClick={onClose}>Cancel</Button>}
        </form>
      ) : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (draft.name.trim()) void add({ ...draft, ...(home === null ? {} : { home }) }); }}>
          <label className="block text-meta font-medium text-faint">Project name
            <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="For example Market research" dir="auto" className={cx('bidi mt-0.5 h-9', INPUT)} />
          </label>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <label className="block text-meta font-medium text-faint">What it is about
              <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} rows={2} dir="auto" className={cx('mt-0.5', TEXTAREA)} />
            </label>
            <label className="block text-meta font-medium text-faint">Goals
              <textarea value={draft.goals} onChange={(e) => setDraft({ ...draft, goals: e.target.value })} rows={2} dir="auto" className={cx('mt-0.5', TEXTAREA)} />
            </label>
          </div>
          <div>
            <label htmlFor={`${uid}-home`} className="block text-meta font-medium text-faint">Location</label>
            <div className="mt-0.5 flex flex-col gap-2 sm:flex-row">
              <input id={`${uid}-home`} value={location} onChange={(e) => setHome(e.target.value)} spellCheck={false} dir="auto" className={cx('bidi h-9 min-w-0 shrink-0 font-mono sm:flex-1', INPUT)} />
              <Button icon={FolderSearch} aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}>Browse</Button>
            </div>
          </div>
          {browsing && <FolderPicker start={location} onPick={(picked) => { setHome(picked); setBrowsing(false); }} onClose={() => setBrowsing(false)} />}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 max-w-[90ch] text-note text-muted">Creates an empty general project (research, planning or writing) in a new folder named after it, inside this location. A location you change is remembered for the next project. For code, use a folder you already have.</p>
            <Button type="submit" tone="primary" icon={Plus} busy={busy} disabled={!draft.name.trim() || !location.trim()}>Create project</Button>
          </div>
          {error && <Notice tone="bad" title="Not created">{error}</Notice>}
          {onClose && <Button tone="quiet" onClick={onClose}>Cancel</Button>}
        </form>
      )}
    </section>
  );
}
