import { describe, expect, it } from 'vitest';
import type { BoardCard, BoardCardRow, CardStatus } from '../../contracts/board.ts';
import { rollup } from '../../server/src/features/agile/rollup.ts';

const epic = { id: 'e', number: 1, title: 'Goal', status: 'todo', kind: 'epic' } as BoardCard;
const child = (status: CardStatus, extra: Partial<BoardCardRow> = {}) => ({ status, blocked: false, criteriaDone: 0, criteriaTotal: 0, updatedAt: '2026-01-01T00:00:00.000Z', ...extra }) as BoardCardRow;
const now = Date.parse('2026-01-01T01:00:00.000Z');

describe('epic roll-up', () => {
  it('counts the children by status and their criteria exactly, and measures the oldest review', () => {
    const r = rollup({ epic, runs: [], children: [child('done', { criteriaDone: 2, criteriaTotal: 2 }), child('done', { criteriaDone: 1, criteriaTotal: 1 }), child('in_review', { criteriaDone: 0, criteriaTotal: 3 }), child('todo')] }, now, 'Spec');
    expect(r.cards).toMatchObject({ total: 4, byStatus: { done: 2, in_review: 1, todo: 1, backlog: 0, in_progress: 0, blocked: 0 } });
    expect(r.criteria).toEqual({ met: 3, total: 6 });
    expect(r.review).toEqual({ waiting: 1, oldestWaitingMs: 3_600_000 });
    expect(r).toMatchObject({ state: 'open', specTitle: 'Spec', number: 1 });
  });

  it('is ready to close only when every child is done, empty with none, blocked when nothing can start', () => {
    expect(rollup({ epic, runs: [], children: [] }, now, null).state).toBe('empty');
    expect(rollup({ epic, runs: [], children: [child('done'), child('done')] }, now, null).state).toBe('ready-to-close');
    expect(rollup({ epic, runs: [], children: [child('done'), child('todo', { blocked: true })] }, now, null).state).toBe('blocked');
    expect(rollup({ epic, runs: [], children: [child('in_progress'), child('todo', { blocked: true })] }, now, null).state).toBe('open');
  });

  it('counts a run with no reported cost as unknown, never as zero dollars', () => {
    const r = rollup({ epic, children: [child('done')], runs: [{ costUsd: 0.5 }, { costUsd: null }, { costUsd: 0.25 }] }, now, null);
    expect(r.spend).toEqual({ usd: 0.75, unknownRuns: 1, estimateUsd: null });
  });
});
