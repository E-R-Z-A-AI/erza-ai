import { ESCALATION_SIGNALS, type EscalationSignal, type RoutingDecision, type SessionRecord, type WorkRequest } from '../../../../contracts/api.ts';
import { HttpError } from '../../shared/http.ts';
import type { RouterDeps } from './decide/types.ts';
import { entryFor } from './executors/candidates.ts';
import type { WorkRouter } from './router.ts';
import { failureOf } from './task-log.ts';

export interface EscalateDeps { deps: RouterDeps; router: WorkRouter; session: (id: string) => SessionRecord | undefined; isLimit: (text: string) => boolean }

// The next decision for the same work after a quality problem: one tier above the last try. A start failure, a limit or a budget stop is not one.
export async function escalate({ deps, router, session, isLimit }: EscalateDeps, sessionId: string, asked: unknown, preview = false, over: { attended?: boolean; within?: string[] } = {}): Promise<RoutingDecision> {
  const record = session(sessionId);
  const stamp = record?.routing;
  if (!record || !stamp) throw new HttpError('That session was not routed, so there is nothing to retry on a stronger tier.', 404);
  if (deps.config.routingEscalation === 'off') throw new HttpError('Retrying on a stronger tier is switched off (ACC_ROUTING_ESCALATION).', 409);
  const failure = failureOf(record, isLimit);
  if (failure === 'start' || failure === 'limit' || failure === 'budget') throw new HttpError(`This stopped because of a ${failure === 'start' ? 'start failure' : failure === 'limit' ? 'usage limit' : 'budget stop'}, not because the work was weak, so a stronger tier would not help. Start it again on another agent.`, 409);
  const signal: EscalationSignal = (ESCALATION_SIGNALS as readonly unknown[]).includes(asked) ? (asked as EscalationSignal) : failure === 'work' ? 'failed' : 'person-retry';
  const model = stamp.chosenModel ?? record.model ?? null;
  const reported = entryFor(deps.catalog(), model);
  const tier = stamp.tier ?? (reported?.toolCalling === true ? reported.tier : null);
  const tried = { executor: { profileId: stamp.chosen, runtime: record.provider, model, tier, effortProfile: null, personaId: record.persona?.id ?? null }, outcome: record.status, signal, costUsd: null };
  const req: WorkRequest = {
    source: stamp.source, projectId: record.projectId, attended: over.attended ?? true, trusted: true, ...(over.within ? { within: over.within } : {}), kind: stamp.kind,
    text: record.events.find((e) => e.kind === 'prompt')?.text ?? '', attempts: Array.from({ length: stamp.attempt }, () => tried),
    legacy: { profileId: stamp.chosen, model: stamp.chosenModel }, ...(stamp.item ? { item: stamp.item } : {}), ...(record.persona ? { personaId: record.persona.id } : {}),
  };
  if (!preview) router.note(sessionId, signal, 'retry on a stronger tier');
  return router.decide({ ...req, estimate: { usd: stamp.estimateUsd, minutes: null, reviewRounds: null } });
}
