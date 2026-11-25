import type { RoutingStamp } from '../../../../contracts/api.ts';
import type { RouterDeps } from './decide/types.ts';
import type { WorkRouter } from './router.ts';

export interface ScheduleModel { model: string; effort?: string; routing: RoutingStamp }
export interface ScheduleWork { projectId: string; providerId: string; mode: string; prompt: string }

// A schedule that lets routing choose its model: only among the profiles of the runtime that passed its manual run, in the mode it passed with, and never at the click tier.
export function scheduleModel(deps: RouterDeps, router: WorkRouter): (s: ScheduleWork) => Promise<ScheduleModel | null> {
  return async (s) => {
    const same = (await deps.choices()).filter((c) => c.profile.runtime === s.providerId).map((c) => c.profile.id);
    const d = await router.decide({ source: 'schedule', projectId: s.projectId, attended: false, text: s.prompt, trusted: true, mode: s.mode, within: same, legacy: { profileId: s.providerId, model: null } });
    if (!d.chosen?.model || d.needsPerson || d.mode === 'off') return null;
    const stamp = router.take(d.id, { profileId: d.chosen.profileId, model: d.chosen.model });
    return stamp ? { model: d.chosen.model, ...(d.effort ? { effort: d.effort } : {}), routing: stamp } : null;
  };
}
