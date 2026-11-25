import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '../../contracts/api.ts';
import { agentActivity } from '../../web/src/features/agents/activity.ts';

const s = (profileId: string | undefined, createdAt: string, updatedAt: string, costUsd: number | null) => ({ profileId, createdAt, updatedAt, costUsd }) as unknown as SessionSummary;

describe("an agent's activity", () => {
  it('counts its runs, its latest, and this month where a cost was reported', () => {
    const now = new Date(2026, 10, 16, 12);
    const list = [
      s('a', new Date(2026, 10, 2).toISOString(), new Date(2026, 10, 3).toISOString(), 1.5),
      s('a', new Date(2026, 10, 10).toISOString(), new Date(2026, 10, 11).toISOString(), null),
      s('a', new Date(2026, 9, 28).toISOString(), new Date(2026, 9, 29).toISOString(), 9),
      s('b', new Date(2026, 10, 5).toISOString(), new Date(2026, 10, 15).toISOString(), 4),
      s(undefined, new Date(2026, 10, 5).toISOString(), new Date(2026, 10, 15).toISOString(), 4),
    ];
    expect(agentActivity(list, 'a', now)).toEqual({ runs: 3, last: new Date(2026, 10, 11).toISOString(), monthUsd: 1.5 });
    expect(agentActivity(list, 'c', now)).toEqual({ runs: 0, last: null, monthUsd: null });
  });
});
