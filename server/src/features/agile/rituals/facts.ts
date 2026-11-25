import type { ReviewQueue } from '../../../../../contracts/agile.ts';
import { workPrefix } from '../../../../../contracts/api.ts';
import type { CardReviewFlag } from '../../../../../contracts/board.ts';
import type { Iteration, IterationChange } from '../../../../../contracts/iterations.ts';
import type { IterationReview, Retro } from '../../../../../contracts/rituals.ts';
import type { AgileConfig } from '../../../shared/config/agile.ts';
import type { Worked } from '../estimate/velocity.ts';
import { buildDigest, type BuiltDigest } from './digest.ts';
import { buildReview } from './review.ts';
import { buildRetro } from './retro.ts';

export interface FactsDeps {
  config: Pick<AgileConfig, 'agileDigestLines' | 'agileStaleReviewHours' | 'agileRetroItems' | 'agileBudgetFactor'>;
  estimates: { worked(projectId: string): Promise<Worked[]> };
  capacity: { queue(projectId: string): Promise<ReviewQueue> };
  stopped: (projectId: string) => Promise<{ cardId: string; text: string }[]>;
  changes: (iterationId: string) => Promise<IterationChange[]>;
  projectName: (projectId: string) => string;
  overrides: (projectId: string, from: number, to: number) => string[];
  asks: (projectId: string) => Promise<string[]>;
  lessons: (projectId: string) => string[];
  flags: (projectId: string, cardId: string) => Promise<CardReviewFlag[]>;
}

const span = (it: Iteration) => [Date.parse(it.committedAt ?? it.startsAt), Date.parse(it.endsAt)] as const;

// Reads what a ritual needs from the features that own it, and hands it to the pure builders; it changes nothing.
export class RitualFacts {
  private readonly d: FactsDeps;
  constructor(d: FactsDeps) { this.d = d; }

  private label(projectId: string) { const prefix = workPrefix(this.d.projectName(projectId)); return (n: number) => `${prefix}-${n}`; }

  async digest(projectId: string, since: string, at: string): Promise<BuiltDigest> {
    const [worked, queue, stopped, asks] = await Promise.all([this.d.estimates.worked(projectId), this.d.capacity.queue(projectId), this.d.stopped(projectId), this.d.asks(projectId)]);
    return buildDigest({
      projectId, since, at, work: worked.map((w) => w.rec), label: this.label(projectId), queue, staleHours: this.d.config.agileStaleReviewHours,
      asks, stopped, overrides: this.d.overrides(projectId, Date.parse(since), Date.parse(at)).length, maxLines: this.d.config.agileDigestLines,
    });
  }

  private async ofIteration(it: Iteration): Promise<{ worked: Worked[]; flags: Map<string, CardReviewFlag[]> }> {
    const ids = new Set(it.cardIds);
    const worked = (await this.d.estimates.worked(it.projectId)).filter((w) => ids.has(w.rec.card.id));
    const flags = new Map<string, CardReviewFlag[]>();
    for (const w of worked) {
      if (w.rec.card.status !== 'in_review' && w.rec.card.status !== 'done') continue;
      const found = await this.d.flags(it.projectId, w.rec.card.id).catch(() => []);
      if (found.length) flags.set(w.rec.card.id, found);
    }
    return { worked, flags };
  }

  async review(it: Iteration): Promise<{ review: IterationReview; label: (cardId: string) => string }> {
    const { worked, flags } = await this.ofIteration(it);
    const [from, to] = span(it);
    const number = new Map(worked.map((w) => [w.rec.card.id, w.rec.card.number]));
    const label = this.label(it.projectId);
    return {
      review: buildReview({ iteration: it, changes: await this.d.changes(it.id), worked, flags, overrides: this.d.overrides(it.projectId, from, to).length, worstMax: this.d.config.agileRetroItems }),
      label: (cardId) => (number.has(cardId) ? label(number.get(cardId)!) : cardId),
    };
  }

  async retro(it: Iteration): Promise<Retro> {
    const { worked, flags } = await this.ofIteration(it);
    const [from, to] = span(it);
    const ids = new Set(it.cardIds);
    const queue = await this.d.capacity.queue(it.projectId);
    return buildRetro({
      iterationId: it.id, worked, label: this.label(it.projectId), flags,
      stale: queue.items.filter((i) => i.stale && ids.has(i.cardId)).map((i) => ({ cardId: i.cardId, ageMs: i.ageMs })), staleHours: this.d.config.agileStaleReviewHours,
      overrides: this.d.overrides(it.projectId, from, to), lessons: this.d.lessons(it.projectId), budgetFactor: this.d.config.agileBudgetFactor, max: this.d.config.agileRetroItems,
    });
  }
}
