import type { CapabilitiesResponse } from '../../../contracts/api.ts';
import { useResource } from './useResource.ts';

export const CAPABILITIES_PATH = '/api/me/capabilities';

export const allows = (caps: CapabilitiesResponse | null, scope: { kind: string; id: string }, type: string, verb: string): boolean =>
  caps?.scopes.some((s) => s.scope.kind === scope.kind && s.scope.id === scope.id && s.resources[type]?.includes(verb)) ?? false;

// Until the answer arrives nothing is allowed, so a control never flashes on and then off.
export function useCapabilities() {
  const { data } = useResource<CapabilitiesResponse>(CAPABILITIES_PATH);
  return { can: (scope: { kind: string; id: string }, type: string, verb: string) => allows(data, scope, type, verb) };
}
