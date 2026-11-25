import { describe, expect, it } from 'vitest';
import { compact, money, moneyTick, percent, span } from '../../web/src/shared/charts/format.ts';
import { keepApart, labelEvery, linear, niceStep, ticks } from '../../web/src/shared/charts/scale.ts';
import { chartBuckets, stateOf } from '../../web/src/features/dashboard/model.ts';
import type { DashboardActivity } from '../../contracts/api.ts';

describe('dashboard chart scales', () => {
  it('steps are 1, 2 or 5 times a power of ten', () => {
    expect(niceStep(10, 4)).toBe(5);
    expect(niceStep(1_234_000, 4)).toBe(500_000);
    expect(niceStep(0.37, 4)).toBe(0.1);
    expect(niceStep(0, 4)).toBe(1);
  });

  it('ticks start at zero and end at a round value at or above the maximum', () => {
    expect(ticks(37, 4)).toEqual([0, 10, 20, 30, 40]);
    expect(ticks(40, 4)).toEqual([0, 10, 20, 30, 40]);
    expect(ticks(0.37, 4)).toEqual([0, 0.1, 0.2, 0.3, 0.4]);
    expect(ticks(0, 4)).toEqual([0, 1]);
    expect(ticks(3_400_000, 2)).toEqual([0, 2_000_000, 4_000_000]);
  });

  it('maps zero to zero and the top to the full height', () => {
    const y = linear(40, 200);
    expect(y(0)).toBe(0);
    expect(y(40)).toBe(200);
    expect(y(10)).toBe(50);
    expect(linear(0, 200)(5)).toBe(0);
  });

  it('prints at most the room it has for labels, always the first and the last', () => {
    const shown = labelEvery(30, 6);
    const printed = Array.from({ length: 30 }, (_, i) => i).filter(shown);
    expect(printed.length).toBeLessThanOrEqual(6);
    expect(printed[0]).toBe(0);
    expect(printed.at(-1)).toBe(29);
    expect(Array.from({ length: 7 }, (_, i) => i).filter(labelEvery(7, 10))).toHaveLength(7);
  });
});

describe('dashboard number formatting', () => {
  it('writes counts, money, shares and durations for people', () => {
    expect(compact(950)).toBe('950');
    expect(compact(1_234_567)).toBe('1.2M');
    expect(compact(12_300)).toBe('12.3K');
    expect(money(3.4)).toBe('$3.40');
    expect(money(0.004)).toBe('< $0.01');
    expect(money(1234.5)).toBe('$1,235');
    expect(moneyTick(20)).toBe('$20');
    expect(moneyTick(2.5)).toBe('$2.50');
    expect(percent(1, 3)).toBe('33%');
    expect(percent(1, 0)).toBe('—');
    expect(span(45_000)).toBe('45 s');
    expect(span(130_000)).toBe('2 min 10 s');
    expect(span(3_900_000)).toBe('1 h 5 min');
    expect(span(2 * 86_400_000 + 3 * 3_600_000)).toBe('2 d 3 h');
  });
});

describe('dashboard chart states', () => {
  const activity = (buckets: string[], end: string) => ({ buckets, end, unit: 'day' } as unknown as DashboardActivity);
  const days = ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08'].map((d) => new Date(`${d}T00:00:00`).toISOString());
  const end = new Date('2026-11-09T00:00:00').toISOString();

  it('marks buckets that end before the records start as having no record', () => {
    const b = chartBuckets(activity(days, end), new Date('2026-11-07T10:00:00').toISOString());
    expect(b.map((x) => x.before)).toEqual([true, true, false, false]);
  });

  it('says nothing was recorded or nothing happened, and still draws a range longer than the history, before it draws a chart', () => {
    expect(stateOf(chartBuckets(activity(days, end), null), null, false, 'none').kind).toBe('empty');
    const late = new Date('2026-11-08T10:00:00').toISOString();
    expect(stateOf(chartBuckets(activity(days, end), late), late, true, 'none').kind).toBe('ok');
    const early = new Date('2026-10-01T00:00:00').toISOString();
    expect(stateOf(chartBuckets(activity(days, end), early), early, false, 'none')).toEqual({ kind: 'empty', text: 'none' });
    expect(stateOf(chartBuckets(activity(days, end), early), early, true, 'none').kind).toBe('ok');
  });
});

describe('end labels on a line chart', () => {
  it('keep their place when apart and drop the one that would touch the one above', () => {
    expect(keepApart([10, 60, 130], 13)).toEqual([0, 1, 2]);
    expect(keepApart([40, 46, 100], 13)).toEqual([0, 2]);
    expect(keepApart([90, 20, 28], 13)).toEqual([0, 1]);
    expect(keepApart([], 13)).toEqual([]);
  });
});
