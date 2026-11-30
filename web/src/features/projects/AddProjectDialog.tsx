import { useEffect, useState } from 'react';
import type { ProjectListItem, WorkspaceResponse } from '../../../../contracts/api.ts';
import { useFirstUseWords } from '../../shared/useFirstUseWords.ts';
import { Bidi, Button, Dialog } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { AddProject } from './AddProject.tsx';
import { ADD_PROJECT_EVENT } from './addProjectRequest.ts';

export function AddProjectDialog({ projects, onChanged, onOpen, onTask }: { projects: ProjectListItem[]; onChanged: () => Promise<void>; onOpen: (id: string) => void; onTask: (id: string, task: string) => void }) {
  const [open, setOpen] = useState(false);
  const [task, setTask] = useState<string | null>(null);
  const { w } = useFirstUseWords();
  const workspace = useResource<WorkspaceResponse>(open ? '/api/workspace' : null).data;
  useEffect(() => {
    const show = (e: Event) => { setTask((e as CustomEvent<string | null>).detail ?? null); setOpen(true); };
    window.addEventListener(ADD_PROJECT_EVENT, show);
    return () => window.removeEventListener(ADD_PROJECT_EVENT, show);
  }, []);
  const opened = (id: string) => (task ? onTask(id, task) : onOpen(id));
  const own = task ? projects.filter((p) => !p.sample) : [];
  return (
    <Dialog open={open} wide title={task ? w.whichFolder : 'Add a project'} onClose={() => setOpen(false)}>
      {own.length > 0 && (
        <section aria-label={w.yourProjects} className="mb-4 space-y-2">
          <h3 className="text-meta font-medium text-faint">{w.yourProjects}</h3>
          <ul className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
            {own.map((p) => <li key={p.id}><Button title={p.path} onClick={() => { setOpen(false); opened(p.id); }}><Bidi>{p.name}</Bidi></Button></li>)}
          </ul>
        </section>
      )}
      <AddProject workspace={workspace} onChanged={onChanged} onOpen={opened} onClose={() => setOpen(false)} autoFocus />
    </Dialog>
  );
}
