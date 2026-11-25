import { describe, expect, it } from 'vitest';
import type { BoardReader, CapacityInputs } from '../../server/src/features/board/index.ts';
import { Capacity } from '../../server/src/features/agile/capacity.ts';

const NOW = Date.parse('2026-01-02T00:00:00.000Z');
const HOUR = 3_600_000;
const iso = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString();
const world = (inputs: Partial<CapacityInputs>, config: Partial<ConstructorParameters<typeof Capacity>[0]['config']> = {}, waiting: Record<string, string> = {}) =>
  new Capacity({
    reader: { capacityInputs: async () => ({ inReview: [], running: [], ...inputs }) } as unknown as BoardReader,
    config: { agileReviewLimit: 5, agileInflightUsdLimit: 0, agileUnknownCostUsd: 0, agileStaleReviewHours: 24, ...config },
    waitingSince: (id) => waiting[id] ?? null, now: () => NOW,
  });
const run = (cardId: string, budgetUsd: number | null, spentUsd = 0, sessionId: string | null = `s-${cardId}`) => ({ cardId, sessionId, since: iso(1), budgetUsd, spentUsd });

describe('review capacity', () => {
  it('counts cards in review and refuses a start at the limit (AC-1)', async () => {
    const c = world({ inReview: [{ cardId: 'a', since: iso(2) }, { cardId: 'b', since: iso(1) }] }, { agileReviewLimit: 2 });
    expect(await c.check('p', null)).toMatchObject({ ok: false, code: 'review-full', count: 2, limit: 2 });
    expect((await world({ inReview: [{ cardId: 'a', since: iso(2) }] }, { agileReviewLimit: 2 }).check('p', null)).ok).toBe(true);
  });

  it('counts a running card whose session waits on a tool approval as one item (AC-3)', async () => {
    const q = await world({ running: [run('a', null), run('b', null)] }, {}, { 's-a': iso(3) }).queue('p');
    expect(q.items).toEqual([expect.objectContaining({ cardId: 'a', kind: 'awaiting-approval' })]);
    expect(q.count).toBe(1);
  });

  it('counts the starts already chosen in the same batch (AC-4)', async () => {
    const c = world({ inReview: [{ cardId: 'a', since: iso(1) }] }, { agileReviewLimit: 3 });
    expect((await c.check('p', null, { count: 1, usd: 0 })).ok).toBe(true);
    expect((await c.check('p', null, { count: 2, usd: 0 })).ok).toBe(false);
  });

  it('refuses on the dollars still in flight, and skips that limit when a running card has unknown spend (AC-7)', async () => {
    const config = { agileInflightUsdLimit: 10 };
    const two = world({ running: [run('a', 6), run('b', 6)] }, config);
    expect(await two.check('p', null)).toMatchObject({ ok: false, code: 'spend-full' });
    expect((await two.queue('p')).inFlightUsd).toBe(12);
    const unknown = world({ running: [run('a', 6), run('b', null)] }, config);
    expect((await unknown.queue('p')).inFlightUsd).toBeNull();
    expect((await unknown.check('p', null)).ok).toBe(true);
    expect((await world({ running: [run('a', 6), run('b', null)] }, { ...config, agileUnknownCostUsd: 3 }).queue('p')).inFlightUsd).toBe(9);
    expect(await world({ running: [run('a', 4, 1)] }, config).check('p', 8)).toMatchObject({ ok: false, code: 'spend-full' });
  });

  it('is off when the limits are zero, and flags a stale review', async () => {
    const c = world({ inReview: [{ cardId: 'a', since: iso(30) }, { cardId: 'b', since: iso(1) }] }, { agileReviewLimit: 0 });
    expect((await c.check('p', null)).ok).toBe(true);
    const q = await c.queue('p');
    expect(q.items.map((i) => i.stale)).toEqual([true, false]);
    expect(q.oldestMs).toBe(30 * HOUR);
  });
});

describe('a budget of $0', () => {
  it('is not a set budget: it adds nothing to the dollars in flight and cannot slip past the ceiling', async () => {
    const config = { agileInflightUsdLimit: 10 };
    const c = world({ running: [run('a', 0, 0)] }, config);
    expect((await c.queue('p')).inFlightUsd).toBeNull();
    const ceiling = new Capacity({
      reader: { capacityInputs: async () => ({ inReview: [], running: [] }) } as unknown as BoardReader,
      config: { agileReviewLimit: 5, agileInflightUsdLimit: 0, agileUnknownCostUsd: 3, agileStaleReviewHours: 24 },
      waitingSince: () => null, ceiling: async () => ({ usd: 5, spentUsd: 4 }), now: () => NOW,
    });
    const refused = await ceiling.check('p', 0);
    expect(refused).toMatchObject({ ok: false, code: 'spend-full' });
    expect(refused.ok ? '' : refused.reason).toContain('$4.00 spent or running of the $5.00 ceiling');
  });
});
