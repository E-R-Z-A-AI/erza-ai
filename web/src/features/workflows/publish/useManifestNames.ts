import type { AgentProfilesResponse, PersonasResponse } from '../../../../../contracts/api.ts';
import type { WorkflowsResponse } from '../../../../../contracts/workflows.ts';
import { useResource } from '../../../shared/useResource.ts';
import type { NameOf } from './manifestWords.ts';

export function useManifestNames(enabled = true): NameOf {
  const personas = useResource<PersonasResponse>(enabled ? '/api/personas' : null).data;
  const profiles = useResource<AgentProfilesResponse>(enabled ? '/api/agents/profiles' : null).data;
  const workflows = useResource<WorkflowsResponse>(enabled ? '/api/workflows' : null).data;
  return (id) => (id.startsWith('persona:') ? personas?.personas.find((p) => `persona:${p.id}` === id)?.name : profiles?.profiles.find((p) => p.id === id)?.label ?? workflows?.workflows.find((w) => w.id === id)?.name) ?? null;
}
