import { describe, expect, it } from 'vitest';
import type { EpicRollup } from '../../contracts/agile.ts';
import type { EstimateRow, PeriodSummary, RoundProgress } from '../../contracts/agile-charts.ts';
import type { IterationPlan, IterationVerdict } from '../../contracts/iterations.ts';
import type { IterationReview } from '../../contracts/rituals.ts';
import { jobLine, jobStateWords, moneyLine } from '../../web/src/features/work/jobs/jobWords.ts';
import { fitLine, startLabel } from '../../web/src/features/work/plan/planWords.ts';
import { approvedLine, costFigure, costLine, dailyMax, estimateLine, timeLine, waitingLine } from '../../web/src/features/work/reports/reportWords.ts';
import { progressLine, resultLine } from '../../web/src/features/work/rounds/roundWords.ts';

const plan = (verdict: IterationVerdict, o: Partial<IterationPlan['load']> = {}): IterationPlan => ({
  iteration: {} as IterationPlan['iteration'], load: { cards: 5, estimatedReviews: 7, estimatedUsd: 4.5, unestimated: 0, ...o }, verdict, suggested: { reviews: 0, usd: null, basis: '' }, changes: [],
});

describe('the fit sentence of a plan', () => {
  it('says it fits, or what it is over', () => {
    expect(fitLine(plan('within'))).toBe('5 cards, about 7 reviews and $4.50. That fits.');
    expect(fitLine(plan('over-reviews'))).toContain('more reviews than you can give');
    expect(fitLine(plan('over-usd'))).toContain('more money than your limit');
    expect(fitLine(plan('over-both'))).toContain('more reviews and more money');
  });
  it('names cards with no estimate, and an empty round', () => {
    expect(fitLine(plan('within', { unestimated: 2 }))).toContain('2 cards have no estimate and count as one review each');
    expect(fitLine(plan('within', { cards: 0 }))).toBe('No cards in this round yet.');
    expect(fitLine(plan('within', { estimatedUsd: null }))).toContain('no estimated money');
  });
  it('turns the start button into Start anyway when over', () => {
    expect(startLabel(plan('within'), false)).toBe('Start this round');
    expect(startLabel(plan('over-usd'), false)).toBe('Start anyway');
    expect(startLabel(plan('within'), true)).toBe('Start anyway');
  });
});

const review = (o: Partial<IterationReview> = {}, usd: Partial<IterationReview['usd']> = {}): IterationReview => ({ iterationId: 'r', goal: '', committed: 7, approved: 5, carried: 2, added: 0, removed: 0, usd: { spent: 9.4, capacity: 8, unknownRuns: 0, ...usd }, reviews: { done: 0, capacity: 0, medianWaitMinutes: null, overrides: 0 }, flagged: [], estimate: { medianAccuracy: null, worst: [] }, hash: '', ...o });

describe('the result of a round', () => {
  it('reads approved, money against its limit and what was carried over', () => {
    expect(resultLine(review())).toBe('5 of 7 approved, $9.40 of a $8.00 limit, 2 carried over');
    expect(resultLine(review({ carried: 0 }, { capacity: null }))).toBe('5 of 7 approved, $9.40');
  });
  it('never shows an unknown cost as $0', () => {
    expect(resultLine(review({}, { spent: 0, unknownRuns: 3 }))).toContain('cost unknown');
    expect(resultLine(review({}, { spent: 0, unknownRuns: 3 }))).not.toContain('$0');
  });
  it('says which day of the round it is, how many wait and how many were added', () => {
    const p: RoundProgress = { iterationId: 'r', from: '2026-03-02T00:00:00Z', to: '2026-03-09T00:00:00Z', today: '2026-03-05', days: [1, 2, 3, 4].map((n) => ({ day: `2026-03-0${n + 1}`, scope: 9, finished: n + 3, approved: n })) };
    expect(progressLine(p, 1)).toBe('Day 4 of 7. 4 of 9 approved, 3 waiting for you, 1 added since the start.');
    expect(progressLine({ ...p, days: [] }, 0)).toBe('Starts when you press Start this round.');
  });
});

const job = (byStatus: Partial<EpicRollup['cards']['byStatus']>, o: Partial<EpicRollup> = {}): EpicRollup => ({
  epicId: 'e', number: 1, title: 'Checkout', status: 'todo', cards: { total: 9, byStatus: { backlog: 0, todo: 0, in_progress: 0, in_review: 0, blocked: 0, done: 0, ...byStatus } }, criteria: { met: 0, total: 0 },
  review: { waiting: 0, oldestWaitingMs: null }, spend: { usd: 0, unknownRuns: 0, estimateUsd: null }, state: 'open', specTitle: null, ...o,
});

describe('a big job in words', () => {
  it('counts the cards that wait for you, and calls not started by that name', () => {
    expect(jobLine(job({ done: 4, in_review: 3, in_progress: 1, todo: 1 }))).toBe('4 of 9 approved, 3 waiting for you, 1 working, 1 not started');
    expect(jobStateWords(job({}, { state: 'blocked' }))).toBe('Not started');
    expect(jobStateWords(job({}, { status: 'done' }))).toBe('Closed');
  });
  it('keeps unknown money unknown', () => {
    expect(moneyLine(job({}, { spend: { usd: 0, unknownRuns: 2, estimateUsd: 5 } }))).toBe('unknown of $5.00 estimate');
    expect(moneyLine(job({}, { spend: { usd: 3, unknownRuns: 0, estimateUsd: null } }))).toBe('$3.00 spent');
  });
});

describe('the report sentences', () => {
  const period = (o: Partial<PeriodSummary>): PeriodSummary => ({ id: 'r', label: 'Tax week', from: '2026-03-02T00:00:00Z', to: '2026-03-08T00:00:00Z', running: false, planned: 7, inRound: 7, approved: 5, usd: 9.4, unknownRuns: 0, limitUsd: 8, ...o });

  it('says how many cards a round approves and how the last one went', () => {
    expect(approvedLine([period({ approved: 5 }), period({ label: 'Polish', approved: 5, planned: 5 })], 'round')).toBe('About 5 cards approved a round. Polish: 5 of 5.');
    expect(approvedLine([], 'round')).toBe('Needs one finished round.');
    expect(approvedLine([period({ planned: null, approved: 3, label: '2 Mar' })], 'week')).toBe('About 3 cards approved a week. 2 Mar: 3 cards approved.');
  });
  it('totals the money, names a round that went over its limit and never turns unknown into $0', () => {
    expect(costLine([period({}), period({ label: 'Polish', usd: 3, limitUsd: 8 })], 'round')).toBe('$12.40 over 2 rounds. Tax week went $1.40 over its limit.');
    expect(costLine([period({ usd: 0, unknownRuns: 2, limitUsd: null })], 'round')).toBe('Cost unknown over 1 round. 2 runs reported no cost.');
    expect(costFigure(period({ usd: 0, unknownRuns: 1 }))).toBe('unknown');
  });
  it('counts the days at the review limit and says what waits now', () => {
    const q = { from: '2026-03-01T00:00:00Z', to: '2026-03-03T00:00:00Z', limit: 2, points: [{ at: '2026-03-01T00:00:00Z', waiting: 0 }, { at: '2026-03-03T00:00:00Z', waiting: 3 }] };
    expect(waitingLine(q, [{ day: 'a', waiting: 2 }, { day: 'b', waiting: 1 }, { day: 'c', waiting: 3 }])).toBe('At the limit on 2 of the last 3 days. 3 wait now.');
    expect(waitingLine({ ...q, limit: 0, points: [{ at: q.from, waiting: 0 }] }, [])).toBe('Nothing waits now.');
  });
  it('reads whether cards cost about their estimate, and how many cost double', () => {
    const row = (ratio: number | null): EstimateRow => ({ cardId: 'c', number: 1, title: 't', estimateUsd: 1, actualUsd: ratio, unknownRuns: ratio === null ? 1 : 0, ratio, doneAt: '' });
    expect(estimateLine({ rows: [row(1), row(1.1), row(2)], medianRatio: 1.1 })).toBe('Typically on estimate. 1 of 3 cards cost about double.');
    expect(estimateLine({ rows: [row(0.4), row(0.5)], medianRatio: 0.45 })).toBe('Typically under estimate.');
    expect(estimateLine({ rows: [row(null)], medianRatio: null })).toBe('No approved card has an estimate and a known cost yet.');
    expect(estimateLine({ rows: [], medianRatio: null })).toBe('Needs an approved card with an estimate.');
  });
  it('says how much of the time was spent waiting for the person', () => {
    expect(timeLine({ agentMinutes: 30 * 60 + 30, reviewWaitMinutes: 41 * 60, blockedMinutes: 0, cards: 3 })).toBe('Cards spent 57% of their time waiting for you: 41 h of 71.5 h.');
    expect(timeLine({ agentMinutes: 0, reviewWaitMinutes: 0, blockedMinutes: 0, cards: 0 })).toBeNull();
  });
  it('takes the most waiting in each day, carrying the count over from before', () => {
    const q = { from: '2026-03-01T12:00:00', to: '2026-03-03T12:00:00', limit: 5, points: [{ at: '2026-03-01T12:00:00', waiting: 1 }, { at: '2026-03-02T09:00:00', waiting: 3 }, { at: '2026-03-02T15:00:00', waiting: 0 }] };
    expect(dailyMax(q).map((d) => d.waiting)).toEqual([1, 3, 0]);
  });
});
