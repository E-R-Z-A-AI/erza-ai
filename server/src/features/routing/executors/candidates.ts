import type { AgentChoice, AgentGroup, CatalogEntry, Payer, RoutingPolicy } from '../../../../../contracts/api.ts';
import { lookupEntry as entryFor } from '../../models/index.ts';
import type { Candidate } from '../decide/types.ts';

export { entryFor };

const PAYER_OF: Record<AgentGroup, Payer> = { subscription: 'plan', service: 'api', local: 'local', program: 'program' };

export const tierOfModel = (entries: CatalogEntry[], model: string | null): string | null => { const e = entryFor(entries, model); return e?.tier && e.toolCalling === true ? e.tier : null; };

// A model that cannot call tools holds no tier (V3). A local model that passed its tool test takes the lowest tier.
export function tierOf(entry: CatalogEntry | null, choice: AgentChoice, policy: Pick<RoutingPolicy, 'tiers'>): string | null {
  if (choice.group === 'local') return choice.state.kind === 'ready' ? policy.tiers[0]! : null;
  if (!entry?.tier || entry.toolCalling !== true || !policy.tiers.includes(entry.tier)) return null;
  return entry.tier;
}

export function candidatesOf(choices: AgentChoice[], entries: CatalogEntry[], policy: Pick<RoutingPolicy, 'tiers'>, effort: (profileId: string) => string | null = () => null, personaId: string | null = null): Candidate[] {
  return choices.map((c) => {
    const entry = entryFor(entries, c.profile.model);
    const tier = tierOf(entry, c, policy);
    return {
      executor: { profileId: c.profile.id, runtime: c.profile.runtime, model: c.profile.model, tier, effortProfile: effort(c.profile.id), personaId, payer: PAYER_OF[c.group] },
      label: c.profile.label, group: c.group, stateKind: c.state.kind, stateDetail: c.state.detail, entry,
      context: c.profile.probe?.context ?? entry?.contextTokens ?? null, local: c.group === 'local', ranked: tier !== null,
    };
  });
}
