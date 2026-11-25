import type { CapacityDecision, CapacityPort, ReviewQueue } from '../../../../contracts/agile.ts';
import type { AgileConfig } from '../../shared/config/agile.ts';
import type { BoardReader } from '../board/index.ts';

const HOUR_MS = 3_600_000;

export interface CapacityDeps {
  reader: BoardReader;
  config: Pick<AgileConfig, 'agileReviewLimit' | 'agileInflightUsdLimit' | 'agileUnknownCostUsd' | 'agileStaleReviewHours'>;
  // When a running session began waiting on a tool approval, or null while it is not waiting.
  waitingSince: (sessionId: string) => string | null;
  // The project's own review limit, or undefined to follow the instance default.
  limitFor?: (projectId: string) => number | undefined;
  // Dollars an active iteration has spent against the ceiling it was committed with.
  ceiling?: (projectId: string) => Promise<{ usd: number; spentUsd: number } | null>;
  now?: () => number;
}

const dollars = (usd: number) => `$${usd.toFixed(2)}`;

// Counts what waits for a person and what money is still in flight. It decides; the board's start code refuses.
export class Capacity implements CapacityPort {
  private readonly d: CapacityDeps;
  constructor(d: CapacityDeps) { this.d = d; }

  async queue(projectId: string): Promise<ReviewQueue> {
    const { config } = this.d;
    const now = (this.d.now ?? Date.now)();
    const inputs = await this.d.reader.capacityInputs(projectId);
    const item = (cardId: string, kind: ReviewQueue['items'][number]['kind'], since: string) => {
      const ageMs = Math.max(0, now - Date.parse(since));
      return { cardId, kind, since, ageMs, stale: ageMs > config.agileStaleReviewHours * HOUR_MS };
    };
    const items = [
      ...inputs.inReview.map((r) => item(r.cardId, 'in-review', r.since)),
      ...inputs.running.flatMap((r) => { const since = r.sessionId ? this.d.waitingSince(r.sessionId) : null; return since ? [item(r.cardId, 'awaiting-approval', since)] : []; }),
    ].sort((a, b) => b.ageMs - a.ageMs);
    let inFlight: number | null = 0;
    for (const r of inputs.running) {
      const left = r.budgetUsd !== null && r.budgetUsd > 0 ? Math.max(0, r.budgetUsd - r.spentUsd) : config.agileUnknownCostUsd > 0 ? config.agileUnknownCostUsd : null;
      inFlight = inFlight === null || left === null ? null : inFlight + left;
    }
    return { projectId, items, count: items.length, limit: this.d.limitFor?.(projectId) ?? config.agileReviewLimit, inFlightUsd: inFlight, inFlightLimitUsd: config.agileInflightUsdLimit > 0 ? config.agileInflightUsdLimit : null, oldestMs: items[0]?.ageMs ?? null };
  }

  async check(projectId: string, extraUsd: number | null, planned = { count: 0, usd: 0 }): Promise<CapacityDecision> {
    const q = await this.queue(projectId);
    const asked = extraUsd !== null && extraUsd > 0 ? extraUsd : null;
    const count = q.count + planned.count;
    if (q.limit > 0 && count >= q.limit) return { ok: false, code: 'review-full', count, limit: q.limit, reason: `Review queue full (${count} of ${q.limit}). Review something before starting more.` };
    if (q.inFlightLimitUsd !== null && q.inFlightUsd !== null) {
      const extra = asked ?? this.d.config.agileUnknownCostUsd;
      const total = q.inFlightUsd + planned.usd;
      if (total >= q.inFlightLimitUsd || total + extra > q.inFlightLimitUsd) return { ok: false, code: 'spend-full', count: total, limit: q.inFlightLimitUsd, reason: `Too much money in flight (${dollars(total)} of ${dollars(q.inFlightLimitUsd)}). Let a running card finish before starting more.` };
    }
    const ceiling = await this.d.ceiling?.(projectId);
    if (ceiling) {
      const total = ceiling.spentUsd + (q.inFlightUsd ?? 0) + planned.usd + (asked ?? this.d.config.agileUnknownCostUsd);
      if (total > ceiling.usd) return { ok: false, code: 'spend-full', count: total, limit: ceiling.usd, reason: `This iteration's dollar ceiling would be passed (${dollars(ceiling.spentUsd + (q.inFlightUsd ?? 0))} spent or running of the ${dollars(ceiling.usd)} ceiling). Raise the capacity or wait for a card to finish.` };
    }
    return { ok: true };
  }
}
