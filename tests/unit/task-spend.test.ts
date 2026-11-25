import { describe, expect, it } from 'vitest';
import type { CatalogEntry, SessionRecord } from '../../contracts/api.ts';
import { dearer, sameModel } from '../../server/src/features/sessions/model-check.ts';
import { budgetStopText, reachedBudget, taskChain, taskSpend } from '../../server/src/features/sessions/task-spend.ts';

const rec = (id: string, costs: (number | undefined)[], link: Partial<SessionRecord> = {}) => ({
  id, ...link, events: costs.map((costUsd) => ({ kind: 'result', ok: true, subtype: 'success', costUsd })),
}) as unknown as SessionRecord;

describe('task spend', () => {
  const a = rec('a', [1, 0.5], { handoffTo: 'b' });
  const b = rec('b', [2], { handoffFrom: 'a', handoffTo: 'c' });
  const c = rec('c', [undefined], { handoffFrom: 'b' });
  const all = new Map([a, b, c].map((r) => [r.id, r]));
  const get = (id: string) => all.get(id);

  it('finds the whole chain from any member', () => {
    expect(taskChain(get, b).map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(taskChain(get, c).map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('sums known costs and keeps unknown as null', () => {
    expect(taskSpend([a, b, c])).toEqual({ costUsd: 3.5, sessions: 3 });
    expect(taskSpend([c])).toEqual({ costUsd: null, sessions: 1 });
  });

  it('reaches a budget only on a known total', () => {
    expect(reachedBudget({ costUsd: 3.5, sessions: 3 }, 3.5)).toBe(true);
    expect(reachedBudget({ costUsd: 3.4, sessions: 3 }, 3.5)).toBe(false);
    expect(reachedBudget({ costUsd: null, sessions: 1 }, 1)).toBe(false);
    expect(reachedBudget({ costUsd: 9, sessions: 1 }, null)).toBe(false);
    expect(budgetStopText(2, 3)).toBe('This task reached its $2 budget across 3 sessions.');
  });
});

describe('model check', () => {
  const entry = (id: string, inPerM: number | null, outPerM: number | null) => ({ id, price: { inPerM, outPerM, checkedAt: null } }) as CatalogEntry;
  const entries = [entry('cheap', 1, 5), entry('dear', 5, 25), entry('unknown', null, null)];

  it('treats a dated form as the same model', () => {
    expect(sameModel('claude-x', 'claude-x-20260101')).toBe(true);
    expect(sameModel('claude-x', 'claude-y')).toBe(false);
  });

  it('is dearer only when both prices are known and the observed one is higher', () => {
    expect(dearer(entries, 'cheap', 'dear')).toBe(true);
    expect(dearer(entries, 'dear', 'cheap')).toBe(false);
    expect(dearer(entries, 'cheap', 'unknown')).toBe(false);
    expect(dearer(entries, 'cheap', 'missing')).toBe(false);
  });
});
