import { FolderPlus, FolderOpen } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ProjectListItem } from '../../../contracts/api.ts';
import { chooseAddProject, focusNext } from '../shared/draft.ts';
import { Popover } from '../shared/ui.tsx';
import { branchOf, parentName } from './projectChoice.ts';
import { ProjectSwitchList } from './ProjectSwitchList.tsx';
import { ProjectTile } from './ProjectTile.tsx';

interface Props { projects: ProjectListItem[] | null; project: ProjectListItem | null; onPick: (id: string | null) => void; onGo: (view: string) => void; bind: (label: string) => object; children: ReactNode }

const POP = 'rail-project-switch';
const BUTTON = 'relative flex h-[42px] w-full flex-none items-center rounded-box px-2.5 text-rail-muted transition-colors duration-(--dur-hover) hover:bg-rail-hover hover:text-rail-ink';

export function RailProjectSlim({ projects, project, onPick, onGo, bind, children }: Props) {
  if (projects === null) return null;
  if (projects.length === 0) {
    return (
      <button type="button" aria-label="Add your first project" className={BUTTON} {...bind('Add your first project')}
        onClick={() => { chooseAddProject('register'); focusNext('projects', 'add'); onGo('projects'); }}>
        <FolderPlus aria-hidden strokeWidth={1.6} className="size-[21px] shrink-0 text-rail-live" />
      </button>
    );
  }
  const parent = project ? parentName(project, projects) : null;
  const name = project ? `${project.name}${parent ? ` in ${parent}` : ''} · ${branchOf(project)}` : 'No project · choose one';
  return (
    <section aria-label="Current project">
      <button type="button" popoverTarget={POP} aria-label={`Project: ${name}`} aria-haspopup="dialog" className={BUTTON} {...bind(name)}>
        {project ? <ProjectTile project={project} className="size-[21px] text-meta" /> : <FolderOpen aria-hidden strokeWidth={1.6} className="size-[21px] shrink-0" />}
      </button>
      <Popover lazy id={POP} label="Switch project">{(close) => <ProjectSwitchList projects={projects} current={project?.id ?? null} onPick={onPick} close={close} />}</Popover>
      {project && <ul className="space-y-0.5">{children}</ul>}
    </section>
  );
}
