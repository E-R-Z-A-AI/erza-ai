import type { RoutingStamp } from '../../../../contracts/api.ts';
import type { WorkRouter } from './router.ts';

export interface AssistantPick { profileId: string; effort?: string; routing: RoutingStamp }

// An Ask ERZA proposal that names no agent: the pick is used only when nothing in the request is flagged risky and nothing needs the person. Otherwise the default agent stays.
export function assistantPicker(router: WorkRouter): (w: { projectId: string; text: string }) => Promise<AssistantPick | null> {
  return async (w) => {
    const d = await router.decide({ source: 'assistant', projectId: w.projectId, attended: false, text: w.text, trusted: true, legacy: null });
    if (!d.chosen?.model || d.needsPerson || d.mode === 'off' || d.read.risk.length) return null;
    const stamp = router.take(d.id, { profileId: d.chosen.profileId, model: d.chosen.model });
    return stamp ? { profileId: d.chosen.profileId, ...(d.effort ? { effort: d.effort } : {}), routing: stamp } : null;
  };
}
