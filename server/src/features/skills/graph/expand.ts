import type { SkillChoice } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { LINK_REASONS, type SkillGraph } from './graph.ts';

export interface CompanionCaps { seeds: number; companions: number; minWeight: number; hubLimit: number }

export const companionCaps = (config: Config): CompanionCaps => ({ seeds: config.skillGraphSeeds, companions: config.skillGraphCompanions, minWeight: config.skillGraphMinWeight, hubLimit: config.skillGraphHubLimit });

// Adds the strongest linked skills of the top picks after them. Ranked picks are never removed, and nothing comes from nothing.
export function withCompanions(chosen: SkillChoice[], graph: SkillGraph, allowed: (id: string) => boolean, caps: CompanionCaps): SkillChoice[] {
  const have = new Set(chosen.map((c) => c.id));
  const offers: (SkillChoice & { weight: number; seed: number })[] = [];
  chosen.slice(0, caps.seeds).forEach((seed, i) => {
    for (const link of graph.links(seed.id)) {
      if (link.weight < caps.minWeight || have.has(link.id) || !allowed(link.id) || graph.citedBy(link.id).length > caps.hubLimit) continue;
      offers.push({ id: link.id, name: link.name, score: Math.round(seed.score * link.weight * 100) / 100, reason: `goes with ${seed.name}: ${LINK_REASONS[link.kind]}`, weight: link.weight, seed: i });
    }
  });
  offers.sort((a, b) => b.weight - a.weight || a.seed - b.seed);
  const added: SkillChoice[] = [];
  for (const { weight: _w, seed: _s, ...offer } of offers) {
    if (added.length >= caps.companions) break;
    if (have.has(offer.id)) continue;
    have.add(offer.id);
    added.push(offer);
  }
  return [...chosen, ...added];
}
