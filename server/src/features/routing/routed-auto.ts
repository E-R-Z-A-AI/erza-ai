import type { AutoDecision, EffortProfile, RoutingDecision } from '../../../../contracts/api.ts';

// With routing on, the composer's Auto line shows the routed pick: the same fields, now naming a model.
export function withRouting(auto: AutoDecision, routed: RoutingDecision, effortProfiles: EffortProfile[]): AutoDecision {
  if (routed.mode === 'off' || routed.factors.some((f) => f.code === 'routing-unavailable' || f.code === 'no-named-models')) return auto;
  const profile = effortProfiles.find((p) => p.id === routed.effort);
  const skipped = routed.skipped.filter((s) => s.code !== 'below-floor' && s.code !== 'no-model').map((s) => ({ agentId: s.profileId, label: s.label, reason: s.reason }));
  const effort = profile ? { effort: { profile: profile.id, effort: profile.effort, reason: 'routing chose it for this kind of work' } } : {};
  if (!routed.chosen) return { ...auto, agentId: null, label: null, reason: routed.reason, skipped, routing: routed };
  return { ...auto, agentId: routed.chosen.profileId, label: routed.label, reason: routed.reason, skipped, ...effort, routing: routed };
}
