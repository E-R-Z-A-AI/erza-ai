import { FolderGit2, NotebookPen } from 'lucide-react';
import { chooseAddProject, focusNext } from '../../shared/draft.ts';
import { plural } from '../../shared/format.ts';
import { ErzaMessage } from '../assistant/index.ts';

const WAYS = [
  [FolderGit2, 'register', 'Add a repository', 'Point at a folder with git, or browse to it. If it carries the Agent Harness Kit, its checks, tasks and evidence appear too.'],
  [NotebookPen, 'create', 'Start a general project', 'A name and a goal are enough. The app creates the folder where you choose; no git or build tools are needed.'],
] as const;

export function StartWithProject({ skills, mcp, onGo }: { skills: number; mcp: number | null; onGo: (view: string) => void }) {
  const add = (mode: 'register' | 'create') => { chooseAddProject(mode); focusNext('projects', 'add'); onGo('projects'); };
  return (
    <ErzaMessage className="space-y-3 max-w-[640px]">
      <p className="m-0 font-medium">Start with a project</p>
      <p className="m-0 text-muted">No project yet. A project is a folder the agents work in: a repository you already have, or a new folder for research, planning or writing. Skills and MCP connections are then enabled per project.</p>
      <div className="flex flex-col gap-1">
        {WAYS.map(([Icon, mode, title, text]) => (
          <button key={title} type="button" onClick={() => add(mode)} className="group flex w-full items-start gap-3 rounded-box p-2 text-start transition-colors hover:bg-bubble-hi">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-bubble-hi text-live"><Icon aria-hidden className="size-5" /></span>
            <span className="min-w-0"><span className="block text-item font-semibold">{title}</span><span className="mt-0.5 block text-note text-muted">{text}</span></span>
          </button>
        ))}
      </div>
      <p className="m-0 text-note text-muted">
        {skills > 0 || (mcp ?? 0) > 0
          ? <>Already found on this machine: {plural(skills, 'skill')}{mcp !== null && <> and {plural(mcp, 'MCP connection')}</>}, ready to enable once a project exists.</>
          : <>No skills or MCP connections were found yet. They appear on their screens once installed or configured.</>}
      </p>
    </ErzaMessage>
  );
}
