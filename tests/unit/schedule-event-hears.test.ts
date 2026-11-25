import { describe, expect, it } from 'vitest';
import type { AppEvent } from '../../server/src/features/events/index.ts';
import { eventProblem, hears } from '../../server/src/features/schedules/event-trigger.ts';

const s = (status?: 'todo' | 'in_review') => ({ id: 's1', projectId: 'p1', event: { name: 'board-card-changed' as const, ...(status ? { status } : {}) } });
const card = (by: 'person' | 'agent' | 'erza' | 'app', entered = true, status: 'todo' | 'in_review' = 'todo'): AppEvent => ({ name: 'board-card-changed', projectId: 'p1', cardId: 'c1', status, by, entered });

describe('AC-40: a schedule on board changes', () => {
  it('hears a card the person created or moved, and nothing the app, ERZA or an agent did', () => {
    expect(hears(s(), card('person'))).toBe(true);
    for (const by of ['agent', 'erza', 'app'] as const) expect(hears(s(), card(by))).toBe(false);
  });

  it('ignores an edit that kept the card in its column, a card of another project, and a column it does not name', () => {
    expect(hears(s(), card('person', false))).toBe(false);
    expect(hears(s(), { ...card('person'), projectId: 'p2' } as AppEvent)).toBe(false);
    expect(hears(s('in_review'), card('person'))).toBe(false);
    expect(hears(s('in_review'), card('person', true, 'in_review'))).toBe(true);
  });

  it('accepts a column only for board-card-changed and only a real one', () => {
    expect(eventProblem({ name: 'board-card-changed', status: 'todo' }, 1000)).toBeNull();
    expect(eventProblem({ name: 'board-card-changed', status: 'nowhere' }, 1000)).toMatch(/status/);
    expect(eventProblem({ name: 'git-head-moved', status: 'todo' }, 1000)).toMatch(/status/);
  });
});
