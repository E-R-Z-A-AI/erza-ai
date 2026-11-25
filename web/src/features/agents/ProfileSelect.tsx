import type { AgentProfile, AgentProfilesResponse, HealthResponse } from '../../../../contracts/api.ts';
import { useResource } from '../../shared/useResource.ts';

export const useHealth = () => useResource<HealthResponse>('/api/health');

export function useAgentProfiles() {
  const { data, error, reload } = useResource<AgentProfilesResponse>('/api/agents/profiles');
  return { profiles: data?.profiles ?? null, runtimes: data?.runtimes ?? [], error, reload };
}

// For a session composer: the chosen profile id goes to POST /api/sessions as profileId.
export function ProfileSelect({ value, onChange, className }: { value: string | null; onChange: (profile: AgentProfile) => void; className?: string }) {
  const { profiles, error } = useAgentProfiles();
  if (!profiles) return <span className="text-note text-faint">{error ?? 'Loading agents…'}</span>;
  return (
    <select aria-label="Agent" className={className ?? 'h-8 rounded-box border border-rule-strong bg-paper px-2 text-body text-ink'} value={value ?? ''}
      onChange={(e) => { const p = profiles.find((x) => x.id === e.target.value); if (p) onChange(p); }}>
      {value === null && <option value="" disabled>Choose an agent</option>}
      {profiles.map((p) => <option key={p.id} value={p.id} disabled={!p.available} title={p.problem ?? p.description}>{p.label}{p.local ? ' (local)' : ''}{p.available ? '' : ' (unavailable)'}</option>)}
    </select>
  );
}
