import type { SandboxStatus } from '../../../../contracts/api.ts';
import { Notice } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';

const longDate = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

export function SandboxDeadline() {
  const { data } = useResource<SandboxStatus>('/api/sandbox');
  if (!data || data.unattendedRequired) return null;
  const ready = data.claude.available || data.codex.available;
  return (
    <Notice tone={ready ? 'neutral' : 'warn'} title={`From ${longDate(data.unattendedRequiredFrom)}, unattended runs that change files need the sandbox`}>
      Workflow and schedule agent steps and team tasks that can change files will start only inside the agent sandbox; read-only runs keep working as today.{' '}
      {ready ? 'This computer has the sandbox, so they will keep running.' : 'This computer has no sandbox available now, so such runs will be refused from that day.'}
    </Notice>
  );
}
