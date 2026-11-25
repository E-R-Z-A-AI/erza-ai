import type { PersonasResponse } from '../../../../contracts/api.ts';
import { useResource } from '../../shared/useResource.ts';

// project: only the personas placed there.
export function usePersonas(project?: string | null) {
  const { data, error, reload } = useResource<PersonasResponse>(project ? `/api/personas?project=${encodeURIComponent(project)}` : '/api/personas');
  return { personas: data?.personas ?? null, flagged: data?.flagged ?? [], error, reload };
}
