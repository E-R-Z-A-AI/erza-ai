import { FolderPlus } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ProjectListItem } from '../../../contracts/api.ts';
import { chooseAddProject, focusNext } from '../shared/draft.ts';
import { requestAddProject } from '../features/projects/index.ts';
import { Combobox } from '../shared/Combobox.tsx';
import { lineOf } from '../shared/projectLine.ts';
import { branchOf, NO_PROJECT, parentName } from './projectChoice.ts';

interface Props { projects: ProjectListItem[] | null; project: ProjectListItem | null; developer: boolean; onPick: (id: string | null) => void; onGo: (view: string) => void; children: ReactNode }

export function RailProject({ projects, project, developer, onPick, onGo, children }: Props) {
  if (projects === null) return <div className="px-2.5 py-2 text-body text-rail-muted">Loading…</div>;
  if (projects.length === 0) {
    return (
      <button type="button" onClick={() => { chooseAddProject('register'); focusNext('projects', 'add'); onGo('projects'); }}
        className="flex h-9 w-full items-center gap-2 rounded-box border border-dashed border-rail-rule px-2.5 text-start text-body font-medium text-rail-ink hover:border-rail-live hover:bg-rail-hover">
        <FolderPlus aria-hidden className="size-4 shrink-0 text-rail-live" />Add your first project
      </button>
    );
  }
  return (
    <section aria-label="Current project" className="rounded-box bg-rail-raised p-2"
      style={project ? { boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${lineOf(project.id)} 50%, transparent)` } : undefined}>
      <Combobox label="Project" value={project?.id ?? NO_PROJECT} placeholder="Find a project…"
        options={[{ value: NO_PROJECT, label: 'No project' }, ...projects.map((p) => ({ value: p.id, label: p.name, parent: parentName(p, projects) ?? undefined, title: p.path, mark: <span aria-hidden data-project-line className="size-2.5 shrink-0 rounded-[3px]" style={{ background: lineOf(p.id) }} /> }))]}
        onChange={(id) => onPick(id === NO_PROJECT ? null : id)}
        buttonClassName="border-rail-rule bg-rail text-rail-ink hover:border-rail-live" />
      <button type="button" onClick={() => requestAddProject()} className="mt-1 flex h-8 w-full items-center gap-2 rounded-box px-2 text-start text-note text-rail-muted hover:bg-rail-hover hover:text-rail-ink"><FolderPlus aria-hidden className="size-3.5 shrink-0 text-rail-live" />Add project</button>
      {developer && project && <div className="mt-1 truncate px-1 text-caption text-rail-muted" title={project.path}>{branchOf(project)}</div>}
      {project && <ul className="mt-1 space-y-0.5">{children}</ul>}
    </section>
  );
}
