import type { CardChecker, DoneGate, GateChecker } from '../../../../contracts/agile.ts';
import type { EvidenceResponse } from '../../../../contracts/api.ts';
import type { CardReviewFlag } from '../../../../contracts/board.ts';
import type { AgileConfig } from '../../shared/config/agile.ts';
import { HttpError } from '../../shared/http.ts';
import type { BoardReader } from '../board/index.ts';
import { doneGate } from './done-gate.ts';
import { reviewOf } from './review.ts';

export interface GateDeps {
  reader: BoardReader;
  config: Pick<AgileConfig, 'agileRequireChecker'>;
  checker: CardChecker;
  evidence: (sessionId: string) => Promise<EvidenceResponse | null>;
  guardStops: (sessionId: string) => string[];
}

// Builds the gate for a card's latest session. It reads and decides; the board stores the result and the person completes the card.
export class GateService {
  private readonly d: GateDeps;
  constructor(d: GateDeps) { this.d = d; }

  async build(projectId: string, cardId: string, fresh: GateChecker | null = null): Promise<DoneGate> {
    const found = await this.d.reader.gateInputs(projectId, cardId);
    if (!found) throw new HttpError('No such card in this project.', 404);
    const { card, sessionId } = found;
    const builtAt = new Date().toISOString();
    const evidence = sessionId ? await this.d.evidence(sessionId).catch(() => null) : null;
    const checker = fresh ?? found.checker;
    const { state, reasons, notice } = doneGate({
      criteria: card.criteria, waivers: card.criteria.filter((c) => c.waived).map((c) => ({ criterionId: c.id, reason: c.waived!.reason })),
      review: sessionId && evidence ? reviewOf(card.id, sessionId, evidence, builtAt) : null, checker,
      config: { requireChecker: this.d.config.agileRequireChecker }, card: { kind: card.kind, nonCode: card.nonCode, hasDoneWhen: !!card.doneWhen },
      guardStops: sessionId ? this.d.guardStops(sessionId) : [],
    });
    return { cardId, sessionId, state, notice, reasons, checker, builtAt };
  }

  async flags(projectId: string, cardId: string): Promise<CardReviewFlag[]> {
    const { sessionId } = (await this.d.reader.gateInputs(projectId, cardId)) ?? { sessionId: null };
    const evidence = sessionId ? await this.d.evidence(sessionId).catch(() => null) : null;
    return sessionId && evidence ? reviewOf(cardId, sessionId, evidence, new Date().toISOString()).flags : [];
  }

  // The checker runs once per call; a card with no doneWhen has nothing to run.
  async check(projectId: string, cardId: string): Promise<DoneGate> {
    const found = await this.d.reader.gateInputs(projectId, cardId);
    const doneWhen = found?.card.doneWhen;
    if (!found || !doneWhen) return this.build(projectId, cardId);
    const { sessionId } = found;
    const checker: GateChecker = sessionId
      ? await this.d.checker.check({ cardId, sessionId, doneWhen, signal: new AbortController().signal }).catch((e: unknown) => ({ result: 'unchecked' as const, reason: `the checker could not run: ${e instanceof Error ? e.message : String(e)}`, costUsd: null }))
      : { result: 'unchecked', reason: 'no session has worked on this card yet.', costUsd: null };
    return this.build(projectId, cardId, checker);
  }
}
