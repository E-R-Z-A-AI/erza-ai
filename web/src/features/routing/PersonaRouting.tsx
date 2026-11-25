import { useState } from 'react';
import type { AgentChoicesResponse, PersonaExecutors, RoutingPolicyResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Notice, Panel } from '../../shared/ui.tsx';
import { useResource } from '../../shared/useResource.ts';
import { POLICY_PATH } from './routingApi.ts';

const SELECT = 'rounded-md border border-rule bg-bubble px-2 py-1 text-body text-ink';

// "Runs on" for a persona: one agent as today, or ERZA picks inside the agents allowed, never below a minimum tier.
export function PersonaRouting({ personaId }: { personaId: string }) {
  const policy = useResource<RoutingPolicyResponse>(`${POLICY_PATH}?personaId=${encodeURIComponent(personaId)}`);
  const choices = useResource<AgentChoicesResponse>('/api/agents/choices');
  const [error, setError] = useState<string | null>(null);
  if (!policy.data) return null;
  const current: PersonaExecutors = policy.data.file.personas[personaId]?.executors ?? { mode: 'fixed' };
  const tiers = policy.data.policy.tiers;
  const save = async (next: PersonaExecutors) => {
    setError(null);
    try { await api(`${POLICY_PATH}/personas/${encodeURIComponent(personaId)}`, { method: 'PUT', body: { patch: { ...policy.data!.file.personas[personaId], executors: next } } }); await policy.reload(); }
    catch (e) { setError((e as Error).message); }
  };
  const allowed = new Set(current.allow ?? []);
  const named = (choices.data?.choices ?? []).filter((c) => c.profile.available && c.profile.model);
  return (
    <Panel label="Persona routing" title="Which agent runs it">
      <div className="space-y-3 p-4 text-body">
        {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
        <fieldset className="space-y-1">
          <legend className="text-label font-medium text-faint">Runs on</legend>
          <label className="flex items-center gap-2"><input type="radio" name="runs-on" checked={current.mode === 'fixed'} onChange={() => void save({ mode: 'fixed' })} />One agent: the one chosen above</label>
          <label className="flex items-center gap-2"><input type="radio" name="runs-on" checked={current.mode === 'routed'} onChange={() => void save({ ...current, mode: 'routed' })} />ERZA picks for each piece of work</label>
        </fieldset>
        {current.mode === 'routed' && (
          <>
            <label className="flex items-center gap-2 text-muted">Never below
              <select aria-label="Minimum tier" value={current.minTier ?? ''} onChange={(e) => void save({ ...current, ...(e.target.value ? { minTier: e.target.value } : { minTier: undefined }) })} className={SELECT}>
                <option value="">no minimum</option>
                {tiers.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <fieldset className="space-y-1">
              <legend className="text-label font-medium text-faint">Agents it may use (none ticked: any of its own kind)</legend>
              {named.slice(0, 12).map((c) => (
                <label key={c.profile.id} className="flex items-center gap-2">
                  <input type="checkbox" checked={allowed.has(c.profile.id)} onChange={(e) => { const next = new Set(allowed); if (e.target.checked) next.add(c.profile.id); else next.delete(c.profile.id); void save({ ...current, allow: [...next] }); }} />
                  <Bidi>{c.profile.label}</Bidi>
                </label>
              ))}
            </fieldset>
          </>
        )}
        <p className="text-meta text-muted">A routed persona keeps every limit it has. The top tier still needs your click.</p>
      </div>
    </Panel>
  );
}
