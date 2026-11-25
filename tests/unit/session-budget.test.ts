import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '../../contracts/api.ts';
import { SessionBudget } from '../../server/src/features/sessions/session-budget.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

const now = new Date().toISOString();
const spent = (id: string, usd: number, over: Partial<SessionRecord> = {}) =>
  ({ id, projectId: 'p1', createdAt: now, events: [{ kind: 'result', ok: true, costUsd: usd, seq: 1, at: now, turn: 1 }], ...over }) as unknown as SessionRecord;

describe('session budget', () => {
  it('stops the next turn at the project month cap, then at the persona cap, and holds a task to its own cap', () => {
    const records = [spent('a', 3), spent('b', 2, { persona: { id: 'writer' } as SessionRecord['persona'] }), spent('c', 1, { projectId: 'p2' })];
    const config = loadConfig({ ...isolatedEnv(tempDir('budget')), ACC_PROJECT_BUDGET_USD_PER_MONTH: '5' });
    const budget = new SessionBudget(config, () => records, (id) => records.find((r) => r.id === id));
    expect(budget.monthBlock('p1')).toMatch(/spent \$5\.00 of its \$5 monthly budget/);
    expect(budget.monthBlock('p2')).toBeNull();
    budget.setPersonaCap((id) => (id === 'writer' ? 2 : null));
    expect(budget.monthBlock('p2', 'writer')).not.toBeNull();
    expect(budget.personaSpend('writer')).toEqual({ usd: 2, sessions: 1 });
    expect(budget.taskSpend(records[0]).costUsd).toBe(3);
    expect(budget.taskBlock(records[0], 2)).not.toBeNull();
    expect(budget.taskBlock(records[0], 10)).toBeNull();
  });
});
