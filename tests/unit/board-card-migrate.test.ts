import { describe, expect, it } from 'vitest';
import { migrate, spec } from '../../server/src/features/workflows/nodes/data/board-card/spec.ts';

describe('a stored board.card config', () => {
  it('AC-5: done becomes In review, doing is dropped, the title becomes a comment, and today\'s shape is left alone', () => {
    expect(migrate({ status: 'done' })).toEqual({ status: 'in_review' });
    expect(migrate({ status: 'doing', title: 'Started' })).toEqual({ comment: 'Started' });
    expect(migrate({ status: 'todo', title: 'Back' })).toEqual({ status: 'todo', comment: 'Back' });
    expect(migrate({ card: 'c1', status: 'done' })).toEqual({ card: 'c1', status: 'in_review' });
    const today = { card: 'c1', status: 'blocked', reason: 'Waits on the API' };
    expect(migrate(today)).toBe(today);
    for (const old of [{ status: 'done' }, { status: 'doing' }, { status: 'todo', title: 'x' }]) expect(spec.config.safeParse(migrate(old)).success, JSON.stringify(old)).toBe(true);
  });

  it('AC-S4: offers neither Done nor In progress', () => {
    for (const status of ['done', 'in_progress', 'doing']) expect(spec.config.safeParse({ card: 'c1', status }).success, status).toBe(false);
  });
});
