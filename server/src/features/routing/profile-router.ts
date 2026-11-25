import type { WorkRequest } from '../../../../contracts/api.ts';
import type { WorkRouter } from './router.ts';

export interface RoutedStep { projectId: string | null; prompt: string; profileId: string; executor?: { kind?: WorkRequest['kind']; minTier?: string; profileIds: string[] } }

// For an agent step whose node lets routing choose: only among the profiles the node lists, unattended, text as data. Any doubt keeps the node's own profile.
export function profileRouter(router: WorkRouter): (step: RoutedStep) => Promise<string> {
  return async (step) => {
    const executor = step.executor;
    if (!executor?.profileIds.length) return step.profileId;
    const d = await router.decide({ source: 'workflow-step', projectId: step.projectId ?? '', attended: false, text: step.prompt, trusted: false, ...(executor.kind ? { kind: executor.kind } : {}), within: executor.profileIds, legacy: { profileId: step.profileId, model: null } });
    return d.chosen && !d.needsPerson && executor.profileIds.includes(d.chosen.profileId) ? d.chosen.profileId : step.profileId;
  };
}
