import { useEffect, useState } from 'react';
import type { WorkspaceResponse } from '../../../../contracts/api.ts';
import { Dialog } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { AddProject } from './AddProject.tsx';
import { ADD_PROJECT_EVENT } from './addProjectRequest.ts';

export function AddProjectDialog({ onChanged, onOpen }: { onChanged: () => Promise<void>; onOpen: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const workspace = useResource<WorkspaceResponse>(open ? '/api/workspace' : null).data;
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(ADD_PROJECT_EVENT, show);
    return () => window.removeEventListener(ADD_PROJECT_EVENT, show);
  }, []);
  return (
    <Dialog open={open} wide title="Add a project" onClose={() => setOpen(false)}>
      <AddProject workspace={workspace} onChanged={onChanged} onOpen={onOpen} onClose={() => setOpen(false)} autoFocus />
    </Dialog>
  );
}
