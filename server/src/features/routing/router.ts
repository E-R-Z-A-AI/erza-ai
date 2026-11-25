import type { OutcomeSignal, RoutingDecision, RoutingStamp, WorkRequest } from '../../../../contracts/api.ts';
import { decide } from './decide/decide.ts';
import { HeldDecisions } from './decide/held.ts';
import { recordPin } from './decide/record.ts';
import type { RouterDeps } from './decide/types.ts';
import type { TaskLog } from './task-log.ts';

export interface WorkRouter {
  decide(req: WorkRequest): Promise<RoutingDecision>;
  take(decisionId: string, started: { profileId: string; model: string | null }): RoutingStamp | null;
  note(sessionId: string, signal: OutcomeSignal, detail?: string): void;
  record(req: WorkRequest & { pinned: { by: 'person' | 'definition' | 'agent'; profileId: string; model?: string } }): RoutingStamp | null;
}

export function createWorkRouter(deps: RouterDeps, log: TaskLog): WorkRouter {
  const held = new HeldDecisions(deps.config.autoDecisionTtlMs);
  return {
    decide: (req) => decide(deps, held, req),
    take: (id, started) => held.take(id, started),
    note: (sessionId, signal, detail) => log.outcome(sessionId, signal, detail),
    record: (req) => recordPin(deps, req),
  };
}
