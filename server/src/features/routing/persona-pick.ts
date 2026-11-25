import type { RoutingStamp, WorkSource } from '../../../../contracts/api.ts';
import type { RouterDeps } from './decide/types.ts';
import type { WorkRouter } from './router.ts';

export interface PersonaPick { profileId: string; effort?: string; routing: RoutingStamp }
export interface PersonaWork { personaId: string; profileId: string; projectId: string; text: string; attended: boolean; source: WorkSource }

// A persona set to "ERZA picks" is routed inside the agents it allows (by default its own runtime's), never below its minimum tier. Anything else keeps its own agent.
export function personaPicker(deps: RouterDeps, router: WorkRouter): (w: PersonaWork) => Promise<PersonaPick | null> {
  return async (w) => {
    const ex = deps.policy.executorsOf(w.personaId);
    if (ex?.mode !== 'routed') return null;
    const choices = await deps.choices();
    const own = choices.find((c) => c.profile.id === w.profileId)?.profile.runtime;
    const within = ex.allow?.length ? ex.allow : choices.filter((c) => c.profile.runtime === own).map((c) => c.profile.id);
    const d = await router.decide({ source: w.source, projectId: w.projectId, attended: w.attended, text: w.text, trusted: true, personaId: w.personaId, within, legacy: { profileId: w.profileId, model: null } });
    if (!d.chosen || d.needsPerson || d.mode === 'off') return null;
    const stamp = router.take(d.id, { profileId: d.chosen.profileId, model: d.chosen.model });
    return stamp ? { profileId: d.chosen.profileId, ...(d.effort ? { effort: d.effort } : {}), routing: stamp } : null;
  };
}
