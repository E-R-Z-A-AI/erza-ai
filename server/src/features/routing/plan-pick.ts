import type { RoutingStamp } from '../../../../contracts/api.ts';
import type { RouterDeps } from './decide/types.ts';
import type { WorkRouter } from './router.ts';

export interface PlanPick { model: string; effort?: string; routing: RoutingStamp }

// A plan's planner and each of its steps run on the plan runtime; routing picks the model among that runtime's profiles. The planner is kind plan, a step is a change.
export function planPicker(deps: RouterDeps, router: WorkRouter): (w: { projectId: string; runtimeId: string; text: string; step: boolean }) => Promise<PlanPick | null> {
  return async (w) => {
    const within = (await deps.choices()).filter((c) => c.profile.runtime === w.runtimeId).map((c) => c.profile.id);
    const d = await router.decide({ source: 'plan-step', projectId: w.projectId, attended: false, text: w.text, trusted: true, kind: w.step ? 'change' : 'plan', within, legacy: { profileId: w.runtimeId, model: null } });
    if (!d.chosen?.model || d.needsPerson || d.mode === 'off') return null;
    const stamp = router.take(d.id, { profileId: d.chosen.profileId, model: d.chosen.model });
    return stamp ? { model: d.chosen.model, ...(w.step && d.effort ? { effort: d.effort } : {}), routing: stamp } : null;
  };
}
