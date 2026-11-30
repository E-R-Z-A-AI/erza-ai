import { ArrowLeftRight } from 'lucide-react';
import type { ProjectListItem } from '../../../contracts/api.ts';
import { Popover } from '../shared/ui.tsx';
import { ProjectSwitchList } from './ProjectSwitchList.tsx';
import { ProjectTile } from './ProjectTile.tsx';
import { SampleBadge } from '../features/sample/index.ts';

const POP = 'bar-project-switch';

export function ProjectBar({ project, projects, onPick, onOpen }: { project: ProjectListItem; projects: ProjectListItem[]; onPick: (id: string | null) => void; onOpen: () => void }) {
  return (
    <div className="mb-4 flex items-center gap-2 max-lg:hidden">
      <span data-volatile className="inline-flex"><ProjectTile project={project} className="size-5 text-meta" /></span>
      <button type="button" onClick={onOpen} title="Open the project page" className="min-w-0 truncate rounded-box text-body font-medium text-muted hover:text-ink" dir="auto">{project.name}</button>
      {project.sample && <SampleBadge />}
      <button type="button" popoverTarget={POP} aria-haspopup="dialog" aria-label="Switch project" title="Switch project"
        className="inline-flex h-7 items-center gap-1 rounded-box px-2 text-meta text-faint hover:bg-bubble hover:text-ink"><ArrowLeftRight aria-hidden className="size-3.5" />Switch</button>
      <Popover lazy id={POP} label="Switch project">{(close) => <ProjectSwitchList projects={projects} current={project.id} onPick={onPick} close={close} />}</Popover>
    </div>
  );
}
