import type { ModelsResponse } from '../../../../contracts/api.ts';
import { useResource } from '../../shared/useResource.ts';

// null until known, so nothing is claimed before the answer is in.
export function useChatReady(): boolean | null {
  const chat = useResource<ModelsResponse>('/api/models').data?.categories.find((c) => c.category === 'chat');
  return chat ? chat.ready : null;
}
