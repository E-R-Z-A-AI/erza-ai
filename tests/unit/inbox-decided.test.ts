import { describe, expect, it } from 'vitest';
import type { AuditRow } from '../../contracts/api.ts';
import { decided } from '../../web/src/features/inbox/decided.ts';

const row = (action: string, at: Date, actor = 'person') => ({ action, at: at.toISOString(), actor, area: 'x', outcome: '' }) as unknown as AuditRow;

describe('what the person decided', () => {
  const now = new Date(2026, 10, 16, 15);
  const rows = [
    row('approval decided', new Date(2026, 10, 16, 9)),
    row('proposal rejected', new Date(2026, 10, 15, 20)),
    row('startup code accepted', new Date(2026, 10, 12, 10)),
    row('copy merged', new Date(2026, 10, 2, 10)),
    row('approval decided', new Date(2026, 9, 30, 10)),
    row('approval decided', new Date(2026, 10, 16, 10), 'app'),
    row('session started', new Date(2026, 10, 16, 11)),
  ];
  it('keeps only the settling actions the person took, newest first, within the span', () => {
    expect(decided(rows, 'today', now).map((r) => r.action)).toEqual(['approval decided']);
    expect(decided(rows, 'yesterday', now).map((r) => r.action)).toEqual(['proposal rejected']);
    expect(decided(rows, 'week', now).map((r) => r.action)).toEqual(['approval decided', 'proposal rejected', 'startup code accepted']);
    expect(decided(rows, 'month', now)).toHaveLength(4);
  });
});
