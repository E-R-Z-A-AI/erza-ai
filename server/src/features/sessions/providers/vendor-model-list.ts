import type { CatalogEntry } from '../../../../../contracts/api.ts';
import { isAgentModel, bareModelId, type DiscoveredModel, type VendorSnapshot } from '../../models/index.ts';
import type { ModelChoice, ModelList } from './types.ts';

export interface VendorListInput {
  runtime: 'gemini' | 'grok';
  catalog: CatalogEntry[];
  snapshot: VendorSnapshot;
  configured: string[];
  keyEnv: string;
}

const dollars = (n: number | null) => (n === null ? '?' : `$${n}`);

function describe(e: CatalogEntry, live: boolean): string {
  const bits = [e.contextTokens ? `${Math.round(e.contextTokens / 1000)}k context` : null, e.price ? `${dollars(e.price.inPerM)} in / ${dollars(e.price.outPerM)} out per 1M tokens` : null, e.checkedAt ? `catalog ${e.checkedAt}` : null].filter(Boolean);
  return `${bits.join(', ') || 'In the shipped catalog'}${live ? '' : '; not seen on the provider\'s own list'}.`;
}

// The shipped catalog gives the metadata; the provider's own list adds what is newer and marks it discovered; ACC_*_MODELS adds the rest.
export function vendorModelList({ runtime, catalog, snapshot, configured, keyEnv }: VendorListInput): ModelList {
  const seen = new Set<string>();
  const models: ModelChoice[] = [];
  const add = (m: ModelChoice) => { if (!seen.has(m.id)) { seen.add(m.id); models.push(m); } };
  const live = new Set(snapshot.models.map((m: DiscoveredModel) => bareModelId(m.id)));
  const keyed = snapshot.at !== null && snapshot.problem === null;
  for (const e of catalog.filter((c) => c.runtimes.includes(runtime))) add({ id: e.id, label: e.id, description: describe(e, !keyed || live.has(e.id)) });
  for (const m of snapshot.models) {
    const id = bareModelId(m.id);
    if (m.toolCalling !== false && isAgentModel(id)) add({ id, label: id, description: 'Discovered from the provider\'s own models list; not in the shipped catalog.' });
  }
  for (const id of configured) add({ id, label: id, description: 'From the model list in the settings.' });
  const problem = snapshot.problem ?? (keyed ? null : `${keyEnv} is not set, so models newer than the shipped catalog cannot be discovered.`);
  return { models, problem };
}
