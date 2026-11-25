import type { SampleState } from '../../../../contracts/api.ts';
import { useResource } from '../../shared/useResource.ts';

export function useSample() {
  const { data, reload } = useResource<SampleState>('/api/sample');
  return { state: data, reload, workflow: (id: string) => !!data?.workflowIds.includes(id) };
}
