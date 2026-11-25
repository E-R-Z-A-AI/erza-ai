import { describe, expect, it } from 'vitest';
import { parseWorkPath, workHref } from '../../web/src/features/work/nav/routes.ts';

describe('work page addresses', () => {
  it('reads each page, a card, a round, its finish page and a big job', () => {
    expect(parseWorkPath([])).toEqual({ page: 'board', card: null });
    expect(parseWorkPath(['card', 'c1'])).toEqual({ page: 'board', card: 'c1' });
    expect(parseWorkPath(['today'])).toEqual({ page: 'today' });
    expect(parseWorkPath(['plan'])).toEqual({ page: 'plan' });
    expect(parseWorkPath(['reports'])).toEqual({ page: 'reports' });
    expect(parseWorkPath(['rounds'])).toEqual({ page: 'rounds', id: null, finish: false });
    expect(parseWorkPath(['rounds', 'r1'])).toEqual({ page: 'rounds', id: 'r1', finish: false });
    expect(parseWorkPath(['rounds', 'r1', 'finish'])).toEqual({ page: 'rounds', id: 'r1', finish: true });
    expect(parseWorkPath(['jobs'])).toEqual({ page: 'jobs', id: null });
    expect(parseWorkPath(['jobs', 'j1'])).toEqual({ page: 'jobs', id: 'j1' });
  });

  it('falls back to the board for anything unknown or incomplete', () => {
    expect(parseWorkPath(['nonsense'])).toEqual({ page: 'board', card: null });
    expect(parseWorkPath(['card'])).toEqual({ page: 'board', card: null });
    expect(parseWorkPath(['rounds', '', 'finish'])).toEqual({ page: 'rounds', id: null, finish: false });
  });

  it('builds addresses that parse back, escaping what needs it', () => {
    expect(workHref('p1')).toBe('#/work/p1');
    expect(workHref('p1', 'rounds', 'r 1', 'finish')).toBe('#/work/p1/rounds/r%201/finish');
    expect(parseWorkPath(workHref('p', 'jobs', 'a/b').split('/').slice(3).map(decodeURIComponent))).toEqual({ page: 'jobs', id: 'a/b' });
  });
});
