import { ProjectRouting } from '../routing/index.ts';

export function ProjectRoutingSlot({ projectId }: { projectId: string }) {
  return <ProjectRouting projectId={projectId} />;
}
