import type { AgentProfileResponse, ProviderKey, ProviderProtocol, ProvidersResponse, ProviderView } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';

const trimmed = (url: string) => url.replace(/\/+$/, '');

// The registry entry for an address, added once: a second agent on the same server reuses it.
export async function ensureProvider(entry: { label: string; protocol: ProviderProtocol; baseUrl: string; key: ProviderKey }): Promise<ProviderView> {
  const { providers } = await api<ProvidersResponse>('/api/providers');
  const same = (p: ProviderView) => !p.implicit && p.protocol === entry.protocol && trimmed(p.baseUrl) === trimmed(entry.baseUrl);
  const held = providers.find(same);
  if (held) return held;
  const added = await api<ProvidersResponse>('/api/providers', { method: 'POST', body: { ...entry, notes: '' } });
  return added.providers.find(same)!;
}

export const createProfile = (body: Record<string, unknown>) =>
  api<AgentProfileResponse>('/api/agents/profiles', { method: 'POST', body: { description: '', envNames: [], ...body } });
