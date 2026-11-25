import { GitBranch } from 'lucide-react';
import { useState } from 'react';
import { Bidi, Details } from '../../shared/ui.tsx';
import { ChangesView } from './ChangesView.tsx';
import { PullChip } from './PullChip.tsx';

export function BranchSection({ projectId, branch }: { projectId: string; branch: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Branch" className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-meta font-semibold text-muted"><GitBranch aria-hidden className="size-3.5" /><Bidi className="font-mono">{branch}</Bidi></h3>
      <PullChip projectId={projectId} branch={branch} />
      <Details label="Changes on this branch" open={open} onToggle={setOpen} className="border-t-0 pt-0">
        {open && <ChangesView projectId={projectId} branch={branch} />}
      </Details>
    </section>
  );
}
