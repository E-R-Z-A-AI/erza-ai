import { describe, expect, it } from 'vitest';
import type { CardStatus } from '../../contracts/board.ts';
import type { Iteration, IterationChange } from '../../contracts/iterations.ts';
import type { IterationReview } from '../../contracts/rituals.ts';
import type { WorkRecord } from '../../server/src/features/board/index.ts';
import { buildEstimateRows } from '../../server/src/features/agile/charts/estimate-rows.ts';
import { roundPeriods, weekPeriods } from '../../server/src/features/agile/charts/periods.ts';
import { buildProgress } from '../../server/src/features/agile/charts/progress.ts';
import { buildQueueHistory } from '../../server/src/features/agile/charts/queue-history.ts';
import { buildTimeSplit } from '../../server/src/features/agile/charts/time-split.ts';
import { statusAt } from '../../server/src/features/agile/charts/timeline.ts';
import { actualOf } from '../../server/src/features/agile/estimate/actuals.ts';
import type { Worked } from '../../server/src/features/agile/estimate/velocity.ts';

const at = (s: string) => Date.parse(s);
const iso = (s: string) => new Date(s).toISOString();

function rec(id: string, p: { created: string; moves?: [string, CardStatus, CardStatus][]; doneAt?: string | null; status?: CardStatus; runs?: { start: string; end: string; cost: number | null }[]; number?: number }): WorkRecord {
  const moves = (p.moves ?? []).map(([when, from, to]) => ({ at: iso(when), from, to }));
  return {
    card: { id, number: p.number ?? 1, title: `Card ${id}`, kind: 'card', status: p.status ?? (moves.at(-1)?.to ?? 'todo'), labels: [], assignee: null, budgetUsd: null, blocked: false, createdAt: iso(p.created), doneAt: p.doneAt ? iso(p.doneAt) : null },
    runs: (p.runs ?? []).map((r) => ({ startedAt: iso(r.start), endedAt: iso(r.end), costUsd: r.cost, filesWritten: 0 })),
    moves,
  };
}
const worked = (r: WorkRecord, usd: number | null = null, now = at('2026-03-31T00:00:00Z')): Worked => ({ rec: r, actual: actualOf(r, usd === null ? null : { cardId: r.card.id, usd, minutes: null, reviewRounds: 1, by: 'person', basis: '', confidence: 'high', at: '2026-01-01T00:00:00Z' }, now) });

function round(p: Partial<Iteration> & { id: string }): Iteration {
  return { projectId: 'p', name: 'Round', goal: '', startsAt: '2026-03-02T00:00:00Z', endsAt: '2026-03-08T23:59:59Z', state: 'active', capacity: { reviews: 5, usd: null }, committedAt: '2026-03-02T00:00:00Z', cardIds: [], committedCardIds: [], createdAt: '2026-03-01T00:00:00Z', closedAt: null, version: 1, ...p };
}

describe('status replay', () => {
  const r = rec('a', { created: '2026-03-02T08:00:00Z', moves: [['2026-03-03T10:00:00Z', 'todo', 'in_progress'], ['2026-03-03T12:00:00Z', 'in_progress', 'in_review'], ['2026-03-04T09:00:00Z', 'in_review', 'todo']] });
  it('knows the status at any moment, and none before the card existed', () => {
    expect(statusAt(r, at('2026-03-02T07:00:00Z'))).toBeNull();
    expect(statusAt(r, at('2026-03-02T09:00:00Z'))).toBe('todo');
    expect(statusAt(r, at('2026-03-03T11:00:00Z'))).toBe('in_progress');
    expect(statusAt(r, at('2026-03-03T13:00:00Z'))).toBe('in_review');
    expect(statusAt(r, at('2026-03-05T00:00:00Z'))).toBe('todo');
  });
});

describe('round progress', () => {
  const now = at('2026-03-05T12:00:00Z');
  const a = rec('a', { created: '2026-03-01T00:00:00Z', moves: [['2026-03-02T10:00:00Z', 'todo', 'in_review'], ['2026-03-03T10:00:00Z', 'in_review', 'todo'], ['2026-03-04T10:00:00Z', 'todo', 'in_review']], doneAt: '2026-03-05T09:00:00Z', status: 'done' });
  const b = rec('b', { created: '2026-03-01T00:00:00Z', moves: [['2026-03-02T11:00:00Z', 'todo', 'in_review']] });
  const c = rec('c', { created: '2026-03-01T00:00:00Z' });
  const win = round({ id: 'r', cardIds: ['a', 'b', 'c'], committedCardIds: ['a', 'b'] });
  const changes: IterationChange[] = [{ at: iso('2026-03-03T12:00:00Z'), kind: 'added', cardId: 'c', reason: '' }, { at: iso('2026-03-05T06:00:00Z'), kind: 'removed', cardId: 'b', reason: '' }];
  const p = buildProgress({ iteration: win, changes, records: [a, b, c], zone: 'UTC', now });

  it('has one day for each day up to now and none after', () => {
    expect(p.days.map((d) => d.day)).toEqual(['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05']);
    expect(p.today).toBe('2026-03-05');
  });
  it('steps the scope up for an added card and down for a removed one', () => {
    expect(p.days.map((d) => d.scope)).toEqual([2, 3, 3, 2]);
  });
  it('lets finished fall when a card goes back for changes, and counts approved by the day it was approved', () => {
    expect(p.days.map((d) => d.finished)).toEqual([2, 1, 2, 1]);
    expect(p.days.map((d) => d.approved)).toEqual([0, 0, 0, 1]);
  });
  it('cuts days in the zone of the person, not in UTC', () => {
    const late = rec('l', { created: '2026-03-01T00:00:00Z', moves: [['2026-03-02T23:30:00Z', 'todo', 'in_review']] });
    const own = round({ id: 'r2', cardIds: ['l'], committedCardIds: ['l'] });
    const tokyo = buildProgress({ iteration: own, changes: [], records: [late], zone: 'Asia/Tokyo', now });
    const utc = buildProgress({ iteration: own, changes: [], records: [late], zone: 'UTC', now });
    expect(tokyo.days.find((d) => d.day === '2026-03-02')?.finished).toBe(0);
    expect(tokyo.days.find((d) => d.day === '2026-03-03')?.finished).toBe(1);
    expect(utc.days.find((d) => d.day === '2026-03-02')?.finished).toBe(1);
  });
  it('shows a window that has ended in full, with no today', () => {
    const ended = buildProgress({ iteration: round({ id: 'r', cardIds: ['a'], committedCardIds: ['a'] }), changes: [], records: [a], zone: 'UTC', now: at('2026-03-20T00:00:00Z') });
    expect(ended.days).toHaveLength(7);
    expect(ended.today).toBeNull();
  });
});

describe('periods', () => {
  const review = (approved: number, committed: number, spent: number): IterationReview => ({ iterationId: 'x', goal: '', committed, approved, carried: 0, added: 0, removed: 0, usd: { spent, capacity: 8, unknownRuns: 1 }, reviews: { done: 0, capacity: 5, medianWaitMinutes: null, overrides: 0 }, flagged: [], estimate: { medianAccuracy: null, worst: [] }, hash: '' });
  it('lists rounds oldest first from their stored reviews, marking the running one, leaving out a planned one', () => {
    const rows = roundPeriods([
      { iteration: round({ id: 'b', name: 'Second', startsAt: '2026-03-09T00:00:00Z', endsAt: '2026-03-15T00:00:00Z', committedAt: '2026-03-09T00:00:00Z', capacity: { reviews: 5, usd: 8 }, cardIds: ['1', '2'] }), review: review(1, 2, 9.4) },
      { iteration: round({ id: 'a', name: 'First', state: 'closed', cardIds: ['1'] }), review: review(5, 7, 3) },
      { iteration: round({ id: 'c', name: 'Later', state: 'planned', startsAt: '2026-04-01T00:00:00Z' }), review: review(0, 0, 0) },
    ], at('2026-03-10T00:00:00Z'), 'UTC');
    expect(rows.map((r) => [r.label, r.approved, r.planned, r.running, r.limitUsd, r.usd, r.unknownRuns])).toEqual([['First', 5, 7, false, null, 3, 1], ['Second', 1, 2, true, 8, 9.4, 1]]);
  });
  it('falls back to calendar weeks with no planned count when rounds are off', () => {
    const done = rec('w', { created: '2026-03-01T00:00:00Z', doneAt: '2026-03-04T12:00:00Z', status: 'done', runs: [{ start: '2026-03-03T00:00:00Z', end: '2026-03-03T01:00:00Z', cost: 2 }] });
    const rows = weekPeriods([worked(done)], 3, at('2026-03-11T12:00:00Z'), 'UTC');
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.approved)).toEqual([0, 1, 0]);
    expect(rows.every((r) => r.planned === null)).toBe(true);
    expect(rows[2].running).toBe(true);
    expect(rows[1].usd).toBe(2);
  });
});

describe('waiting for you over time', () => {
  const a = rec('a', { created: '2026-03-01T00:00:00Z', moves: [['2026-03-02T00:00:00Z', 'todo', 'in_review'], ['2026-03-04T00:00:00Z', 'in_review', 'todo']] });
  const b = rec('b', { created: '2026-03-01T00:00:00Z', moves: [['2026-03-03T00:00:00Z', 'todo', 'in_review']] });
  it('runs a count from the status moves, starting with what already waited', () => {
    const q = buildQueueHistory([a, b], at('2026-03-02T12:00:00Z'), at('2026-03-05T00:00:00Z'), 5, 400);
    expect(q.points.map((p) => p.waiting)).toEqual([1, 2, 1, 1]);
    expect(q.limit).toBe(5);
  });
  it('merges old points when there are more than the cap', () => {
    const many = rec('m', { created: '2026-01-01T00:00:00Z', moves: Array.from({ length: 200 }, (_, i): [string, CardStatus, CardStatus] => [new Date(at('2026-03-01T00:00:00Z') + i * 600_000).toISOString(), i % 2 ? 'in_review' : 'todo', i % 2 ? 'todo' : 'in_review']) });
    const q = buildQueueHistory([many], at('2026-03-01T00:00:00Z'), at('2026-03-03T00:00:00Z'), 5, 40);
    expect(q.points.length).toBeLessThanOrEqual(40);
  });
});

describe('estimate against cost', () => {
  const from = at('2026-03-01T00:00:00Z');
  const to = at('2026-03-30T00:00:00Z');
  const priced = rec('p', { created: '2026-03-01T00:00:00Z', number: 1, doneAt: '2026-03-10T00:00:00Z', status: 'done', runs: [{ start: '2026-03-02T00:00:00Z', end: '2026-03-02T01:00:00Z', cost: 6 }] });
  const unknown = rec('u', { created: '2026-03-01T00:00:00Z', number: 2, doneAt: '2026-03-11T00:00:00Z', status: 'done', runs: [{ start: '2026-03-02T00:00:00Z', end: '2026-03-02T01:00:00Z', cost: null }] });
  const bare = rec('b', { created: '2026-03-01T00:00:00Z', number: 3, doneAt: '2026-03-12T00:00:00Z', status: 'done' });
  const all = [worked(priced, 2), worked(unknown, 2), worked(bare)];

  it('keeps an unknown cost unknown, counts cards with no estimate, and orders by how far the cost missed', () => {
    const r = buildEstimateRows(all, new Map(), from, to, 12);
    expect(r.rows.map((x) => x.cardId)).toEqual(['p', 'u']);
    expect(r.rows[0]).toMatchObject({ estimateUsd: 2, actualUsd: 6, ratio: 3 });
    expect(r.rows[1]).toMatchObject({ actualUsd: null, ratio: null, unknownRuns: 1 });
    expect(r.noEstimate).toBe(1);
    expect(r.medianRatio).toBe(3);
  });
  it('compares against the estimate in force at the first start, so a later edit cannot flatter the card', () => {
    const trail = new Map([['p', [{ at: '2026-03-01T12:00:00Z', usd: 4 }, { at: '2026-03-05T00:00:00Z', usd: 6 }]]]);
    expect(buildEstimateRows(all, trail, from, to, 12).rows.find((x) => x.cardId === 'p')).toMatchObject({ estimateUsd: 4, ratio: 1.5 });
  });
  it('shows at most the rows asked for', () => {
    expect(buildEstimateRows(all, new Map(), from, to, 1).rows).toHaveLength(1);
  });
});

describe('where the time went', () => {
  it('adds agent, waiting and blocked minutes of the cards approved in the window', () => {
    const r = rec('t', { created: '2026-03-01T00:00:00Z', moves: [['2026-03-01T01:00:00Z', 'todo', 'in_progress'], ['2026-03-01T02:00:00Z', 'in_progress', 'in_review'], ['2026-03-01T05:00:00Z', 'in_review', 'blocked'], ['2026-03-01T06:00:00Z', 'blocked', 'done']], doneAt: '2026-03-01T06:00:00Z', status: 'done', runs: [{ start: '2026-03-01T01:00:00Z', end: '2026-03-01T02:00:00Z', cost: 1 }] });
    const t = buildTimeSplit([worked(r)], at('2026-02-28T00:00:00Z'), at('2026-03-02T00:00:00Z'));
    expect(t).toEqual({ agentMinutes: 60, reviewWaitMinutes: 180, blockedMinutes: 60, cards: 1 });
    expect(buildTimeSplit([worked(r)], at('2026-03-05T00:00:00Z'), at('2026-03-09T00:00:00Z')).cards).toBe(0);
  });
});
