import type { RoutingDecision, RoutingStamp } from '../../../../../contracts/api.ts';

interface Held { at: number; decision: RoutingDecision; tiers: string[]; tierOf: Record<string, string | null> }

// Decisions wait here until the start they were shown for takes one; a restart drops them and the next start decides again.
export class HeldDecisions {
  private readonly ttlMs: number;
  private readonly held = new Map<string, Held>();

  constructor(ttlMs: number) { this.ttlMs = ttlMs; }

  remember(decision: RoutingDecision, tiers: string[], tierOf: Record<string, string | null>): void {
    const now = Date.now();
    for (const [id, h] of this.held) if (now - h.at > this.ttlMs) this.held.delete(id);
    this.held.set(decision.id, { at: now, decision, tiers, tierOf });
  }

  take(id: string, started: { profileId: string; model: string | null }): RoutingStamp | null {
    const h = this.held.get(id);
    this.held.delete(id);
    if (!h || Date.now() - h.at > this.ttlMs || h.decision.mode === 'off') return null;
    const d = h.decision;
    const picked = d.picked;
    const overridden = !picked || picked.profileId !== started.profileId || (!!picked.model && !!started.model && picked.model !== started.model);
    const tier = h.tierOf[started.profileId] ?? null;
    const below = tier !== null && h.tiers.indexOf(tier) < h.tiers.indexOf(d.floor);
    return {
      decisionId: d.id, mode: d.mode, source: d.source, policy: d.policy, kind: d.read.kind, size: d.read.size, critical: d.read.critical, floor: d.floor, tier,
      picked: picked?.profileId ?? null, pickedModel: picked?.model ?? null, chosen: started.profileId, chosenModel: started.model, overridden,
      legacy: d.legacy?.profileId ?? null, legacyModel: d.legacy?.model ?? null,
      reasonCodes: d.factors.map((f) => f.code), reason: d.reason, estimateUsd: d.estimate.usd, skippedCodes: [...new Set(d.skipped.map((s) => s.code))],
      decidedBy: d.read.decidedBy, belowFloor: below, attempt: d.attempt, ...(d.escalatedFrom ? { escalatedFrom: d.escalatedFrom } : {}),
    };
  }
}
