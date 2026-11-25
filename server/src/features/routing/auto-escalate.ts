import type { RoutingStamp, SessionRecord } from '../../../../contracts/api.ts';
import type { RouterDeps } from './decide/types.ts';
import { escalate, type EscalateDeps } from './escalate.ts';
import { failureOf } from './task-log.ts';

export interface AutoRetry { profileId: string; model?: string; effort?: string; routing: RoutingStamp }
export type AutoEscalation = (failed: SessionRecord) => Promise<AutoRetry | null>;

export interface AutoDeps extends EscalateDeps { note: (note: { title: string; message: string; projectId: string }) => void }

// For unattended work that routing picked (a definition's own pick is never raised), unless escalation is off: at most routingEscalationsMax tries above the first, one tier up, inside the failed runtime, never after a start failure, a limit or a budget stop.
export function autoEscalation({ deps, router, session, isLimit, note }: AutoDeps): AutoEscalation {
  return async (failed) => {
    const c = (deps as RouterDeps).config;
    const stamp = failed.routing;
    if (c.routingEscalation === 'off' || !stamp || stamp.reasonCodes.includes('pinned') || !failed.unattended || failureOf(failed, isLimit) !== 'work') return null;
    const held = (why: string) => { note({ title: 'Work held after a retry', message: why, projectId: failed.projectId }); return null; };
    if (stamp.attempt - 1 >= c.routingEscalationsMax) return held(`"${failed.title}" failed again after ${c.routingEscalationsMax} automatic retr${c.routingEscalationsMax === 1 ? 'y' : 'ies'} on a stronger tier, so it is held for you.`);
    const same = (await deps.choices()).filter((x) => x.profile.runtime === failed.provider).map((x) => x.profile.id);
    try {
      const d = await escalate({ deps, router, session, isLimit }, failed.id, undefined, false, { attended: false, within: same });
      if (!d.chosen || d.needsPerson) return held(`"${failed.title}" failed and no stronger agent may take it without you: ${d.reason}`);
      const stampOf = router.take(d.id, { profileId: d.chosen.profileId, model: d.chosen.model });
      return stampOf ? { profileId: d.chosen.profileId, ...(d.chosen.model ? { model: d.chosen.model } : {}), ...(d.effort ? { effort: d.effort } : {}), routing: { ...stampOf, escalatedFrom: failed.routing?.decisionId } } : null;
    } catch { return null; }
  };
}
