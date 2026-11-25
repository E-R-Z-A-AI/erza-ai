import type { BoardCard } from '../../../../../contracts/board.ts';
import type { CardActual, CardCost, CardEstimate, EstimateInput, EstimateProposal, EstimatorPort, Velocity } from '../../../../../contracts/estimate.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';
import { HttpError } from '../../../shared/http.ts';
import { DAY_MS } from '../../../shared/time.ts';
import type { BoardReader } from '../../board/index.ts';
import { actualOf } from './actuals.ts';
import { proposeFromHistory } from './history.ts';
import type { EstimateStore } from './store.ts';
import { velocityOf, type Worked } from './velocity.ts';

const CENTS = 100;

export interface EstimateDeps {
  reader: BoardReader; store: EstimateStore; estimator: EstimatorPort;
  config: Pick<AgileConfig, 'agileHistoryMin' | 'agileBudgetFactor' | 'agileVelocityDays'>;
  card: (projectId: string, cardId: string) => Promise<BoardCard | null>;
  // Fills a budget only where the person has set none; a typed budget is never replaced.
  defaultBudget: (projectId: string, cardId: string, usd: number) => Promise<void>;
  note: (projectId: string, cardId: string, data: Record<string, string | number | null>) => Promise<void>;
  now?: () => number;
}

export class EstimateService {
  private readonly d: EstimateDeps;
  constructor(d: EstimateDeps) { this.d = d; }
  private now() { return (this.d.now ?? Date.now)(); }

  async worked(projectId: string): Promise<Worked[]> {
    const estimates = await this.d.store.forProject(projectId);
    return (await this.d.reader.work(projectId)).map((rec) => ({ rec, actual: actualOf(rec, estimates.get(rec.card.id) ?? null, this.now()) }));
  }

  async costs(projectId: string): Promise<CardCost[]> {
    return (await this.worked(projectId)).filter((w) => w.rec.card.kind !== 'epic').map(({ rec, actual }) => ({
      cardId: rec.card.id, estimateUsd: actual.estimate?.usd ?? null, reviewRounds: actual.estimate?.reviewRounds ?? null, actualUsd: actual.usd, unknownRuns: actual.unknownRuns,
    }));
  }

  private async need(projectId: string, cardId: string): Promise<BoardCard> {
    const card = await this.d.card(projectId, cardId);
    if (!card || card.kind === 'epic') throw new HttpError('No such card in this project.', 404);
    return card;
  }

  async read(projectId: string, cardId: string): Promise<{ estimate: CardEstimate | null; actual: CardActual }> {
    await this.need(projectId, cardId);
    const mine = (await this.worked(projectId)).find((w) => w.rec.card.id === cardId)!;
    return { estimate: mine.actual.estimate, actual: mine.actual };
  }

  async set(projectId: string, cardId: string, input: EstimateInput): Promise<CardEstimate> {
    await this.need(projectId, cardId);
    const basis = input.from ? `Set by you from a ${input.fromBy === 'model' ? 'model' : 'history'} proposal. ${input.from}` : 'Set by you.';
    return this.save(projectId, cardId, { usd: input.usd, minutes: input.minutes ?? null, reviewRounds: input.reviewRounds ?? 1, by: 'person', basis, confidence: 'high' });
  }

  private async save(projectId: string, cardId: string, p: EstimateProposal): Promise<CardEstimate> {
    const before = await this.d.store.get(cardId);
    const estimate: CardEstimate = { cardId, ...p, usd: Math.round(p.usd * CENTS) / CENTS, at: new Date(this.now()).toISOString() };
    await this.d.store.put(projectId, estimate);
    await this.d.note(projectId, cardId, { field: 'estimate', from: before?.usd ?? null, to: estimate.usd, by: estimate.by });
    const budget = Math.round(estimate.usd * this.d.config.agileBudgetFactor * CENTS) / CENTS;
    if (budget > 0) await this.d.defaultBudget(projectId, cardId, budget);
    return estimate;
  }

  // History first; the model is asked only when no similar approved card exists.
  async propose(projectId: string, cardId: string): Promise<{ proposal: EstimateProposal | null; reason: string | null }> {
    const card = await this.need(projectId, cardId);
    const worked = await this.worked(projectId);
    const fromHistory = proposeFromHistory(card, worked, this.d.config.agileHistoryMin);
    if (fromHistory) return { proposal: fromHistory, reason: null };
    const proposal = await this.d.estimator.propose(card, worked.map((w) => w.actual));
    return { proposal, reason: proposal ? null : 'Unknown: no similar card has run and finished yet, and the model gave no usable estimate. You can type one.' };
  }

  async velocity(projectId: string, windowDays?: number): Promise<Velocity> {
    const now = this.now();
    const days = windowDays && windowDays > 0 ? windowDays : this.d.config.agileVelocityDays;
    return velocityOf(await this.worked(projectId), now - days * DAY_MS, now);
  }
}
