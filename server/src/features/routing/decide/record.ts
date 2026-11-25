import { randomUUID } from 'node:crypto';
import type { RoutingStamp, WorkRequest } from '../../../../../contracts/api.ts';
import { entryFor } from '../executors/candidates.ts';
import { policyHash } from '../policy/store.ts';
import { rankOf } from '../policy/tiers.ts';
import { estimateFor } from './estimate.ts';
import { planTier } from './plan.ts';
import { readWork } from './read.ts';
import type { RouterDeps } from './types.ts';

// A start whose agent a definition or a person already named: nothing is picked, but the reading, the floor and the
// tier that runs are recorded so the report can count below-floor starts and cost by kind. Synchronous, so every start path can use it.
export function recordPin(deps: RouterDeps, req: WorkRequest & { pinned: { by: 'person' | 'definition' | 'agent'; profileId: string; model?: string } }): RoutingStamp | null {
  try {
    if (deps.policy.mode(req.source, req.projectId, req.personaId) === 'off') return null;
    const policy = deps.policy.effective(req.projectId, req.personaId);
    const read = readWork(req, policy, deps);
    const plan = planTier(req, read, policy);
    const model = req.pinned.model ?? null;
    const entry = entryFor(deps.catalog(), model);
    const tier = entry?.tier && entry.toolCalling === true && policy.tiers.includes(entry.tier) ? entry.tier : null;
    const who = { profileId: req.pinned.profileId, model };
    const estimate = estimateFor(deps, policy, { ...who, runtime: '', tier, effortProfile: null, personaId: req.personaId ?? null }, null, read.kind, read.size, req);
    return {
      decisionId: randomUUID(), mode: 'on', source: req.source, policy: policyHash(policy), kind: read.kind, size: read.size, critical: read.critical, floor: plan.floor, tier,
      picked: null, pickedModel: null, chosen: who.profileId, chosenModel: model, overridden: false, legacy: who.profileId, legacyModel: model,
      reasonCodes: ['pinned', ...plan.floorFactors.map((f) => f.code)], reason: `Set by ${req.pinned.profileId}'s definition; routing only records it.`, estimateUsd: estimate.usd, skippedCodes: [],
      decidedBy: 'rules', belowFloor: tier !== null && rankOf(policy, tier) < rankOf(policy, plan.floor), attempt: 1,
    };
  } catch (error) {
    console.warn(`Routing: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
