import type { RoutingStamp, SessionStage } from '../../../../contracts/api.ts';
import type { WorkRouter } from './router.ts';

export interface StartInput { decisionId?: string; projectId: string; text: string; profileId: string; model: string | null; stage: SessionStage | null; cardId?: string; personaId?: string; mode?: string }

// Every session start leaves a stamp. One that came from a routed pick is compared with the pick; any other is the person's own choice, recorded against what routing would have used.
export function startStamper(router: WorkRouter, modelOf: (profileId: string) => string | null): (input: StartInput) => Promise<RoutingStamp | null> {
  return async (input) => {
    const model = input.model ?? modelOf(input.profileId);
    if (input.decisionId) {
      const stamp = router.take(input.decisionId, { profileId: input.profileId, model });
      if (stamp) return stamp;
    }
    if (!input.profileId) return null;
    const decision = await router.decide({
      source: input.cardId ? 'card' : 'chat', projectId: input.projectId, attended: true, text: input.text, trusted: true, stage: input.stage,
      ...(input.personaId ? { personaId: input.personaId } : {}), ...(input.mode ? { mode: input.mode } : {}),
      pinned: { by: 'person', profileId: input.profileId, ...(input.model ? { model: input.model } : {}) }, legacy: { profileId: input.profileId, model },
    });
    return router.take(decision.id, { profileId: input.profileId, model });
  };
}
