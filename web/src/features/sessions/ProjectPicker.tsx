import { ChevronDown } from 'lucide-react';
import { useId } from 'react';
import type { ProjectListItem } from '../../../../contracts/api.ts';
import { Bidi, Popover, ProjectMark } from '../../shared/ui.tsx';
import { ChoiceList } from './ChoiceList.tsx';

// The project a new chat runs in, named as the heading and changed in place.
export function ProjectPicker({ project, projects, onPick }: { project: ProjectListItem; projects: ProjectListItem[]; onPick?: (id: string) => void }) {
  const id = useId();
  // The personal space is not a project, so it wears no project line.
  const name = project.personal ? <Bidi className="tracking-normal">{project.name}</Bidi> : <ProjectMark id={project.id} name={<Bidi className="tracking-normal">{project.name}</Bidi>} className="gap-3 [&>[data-project-line]]:size-3" />;
  if (!onPick || projects.length < 2) return name;
  return (
    <>
      <button type="button" popoverTarget={id} aria-haspopup="dialog" title="Start the chat in another project"
        className="inline-flex max-w-full min-w-0 items-center gap-2 rounded-box px-2 py-0.5 transition-colors hover:bg-sunk">
        <span className="sr-only">Project: </span>{name}<ChevronDown aria-hidden className="size-5 shrink-0 text-faint" />
      </button>
      <Popover id={id} label="Project" className="sm:w-[min(22rem,calc(100vw-2rem))]">
        {(close) => (
          <ChoiceList label="Start the chat in" value={project.id}
            options={projects.map((p) => ({ value: p.id, label: <ProjectMark id={p.id} name={<Bidi>{p.name}</Bidi>} />, detail: p.git?.branch ? <>on <span className="font-mono">{p.git.branch}</span></> : undefined }))}
            onChoose={(next, by) => { if (by === 'pointer' && next !== project.id) { close(); onPick(next); } }} />
        )}
      </Popover>
    </>
  );
}
