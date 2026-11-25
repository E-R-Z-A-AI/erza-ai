import { useState, type ReactNode } from 'react';
import { Button, Dialog } from '../../shared/ui.tsx';
import { useRuns } from './useRuns.ts';

// ask(): runs go at once, or after the person has been told that an agent in study mode can only read.
export function useStudyGate(projectId: string, onGo: (view: string) => void): { study: boolean; ask: (go: () => void, proceed?: string) => void; dialog: ReactNode } {
  const { data } = useRuns(projectId);
  const study = data?.study === true;
  const [pending, setPending] = useState<{ go: () => void; proceed: string } | null>(null);
  const close = () => setPending(null);
  const dialog = (
    <Dialog open={pending !== null} title="Study mode is on" onClose={close}
      actions={<><Button onClick={close}>Cancel</Button><Button onClick={() => { close(); onGo('overview'); }}>Open the setting</Button><Button tone="primary" onClick={() => { const held = pending; close(); held?.go(); }}>{pending?.proceed ?? 'Start anyway'}</Button></>}>
      <p>The agent can only read this project, so work that changes files, such as writing a spec, will not finish.</p>
      <p>Turn study mode off first if you want changes.</p>
    </Dialog>
  );
  return { study, ask: (go, proceed = 'Start anyway') => (study ? setPending({ go, proceed }) : go()), dialog };
}
