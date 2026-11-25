import { useState } from 'react';
import type { CatalogResponse, RoutingPolicyResponse } from '../../../../contracts/api.ts';
import { api } from '../../shared/api.ts';
import { Bidi, Notice, Panel } from '../../shared/ui.tsx';

const SELECT = 'rounded-md border border-rule bg-bubble px-2 py-1 text-body text-ink';

export function TierModels({ policy, catalog, onChanged }: { policy: RoutingPolicyResponse; catalog: CatalogResponse; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const tiers = policy.policy.tiers;
  const withTools = catalog.entries.filter((e) => e.toolCalling === true && e.runtimes.length > 0);
  const set = async (provider: string, id: string, tier: string) => {
    setError(null);
    try { await api(`/api/models/catalog/${encodeURIComponent(provider)}/${encodeURIComponent(id)}`, { method: 'PUT', body: { tier: tier || null } }); onChanged(); }
    catch (e) { setError((e as Error).message); }
  };
  return (
    <Panel label="Tiers and models" title="Tiers and models">
      <p className="border-b border-rule px-4 py-2.5 text-body text-muted">A tier is a quality class, not a vendor or a price. A model with no tier is Unrated and is used only when you pick it yourself. A short name an agent reports, such as opus, takes the tier of the model it is listed under.</p>
      {error && <Notice tone="bad" title="Not saved">{error}</Notice>}
      <ul className="divide-y divide-rule">
        {[...tiers, ''].map((tier) => {
          const models = withTools.filter((e) => (e.tier && tiers.includes(e.tier) ? e.tier : '') === tier);
          if (!models.length) return null;
          return (
            <li key={tier || 'none'} className="px-4 py-2.5">
              <p className="font-medium text-ink">{tier || 'Unrated'}</p>
              <ul className="mt-1 space-y-1">
                {models.map((e) => (
                  <li key={`${e.provider}/${e.id}`} className="flex flex-wrap items-center justify-between gap-2 text-body">
                    <span><Bidi>{e.id}</Bidi>{e.aliases?.length ? <span className="text-muted"> · also <Bidi>{e.aliases.join(', ')}</Bidi></span> : null}</span>
                    <select aria-label={`Tier of ${e.id}`} value={e.tier ?? ''} onChange={(ev) => void set(e.provider, e.id, ev.target.value)} className={SELECT}>
                      <option value="">Unrated</option>
                      {tiers.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
