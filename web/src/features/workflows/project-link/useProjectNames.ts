import type { ProjectsResponse } from '../../../../../contracts/projects.ts';
import { useResource } from '../../../shared/useResource.ts';

export function useProjectNames() {
  const projects = useResource<ProjectsResponse>('/api/projects').data?.projects ?? [];
  return { projects, nameOf: (id: string | undefined) => (id ? projects.find((p) => p.id === id)?.name ?? id : undefined) };
}
