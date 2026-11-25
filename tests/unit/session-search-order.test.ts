import { describe, expect, it } from 'vitest';
import { order } from '../../server/src/features/session-search/order.ts';

const NOW = Date.parse('2026-11-11T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe('the order of past-conversation matches', () => {
  it('puts messages holding every word first, however old', () => {
    const found = [
      { id: 'partial-new', rank: -9, at: ago(0), complete: false },
      { id: 'complete-old', rank: -1, at: ago(400), complete: true },
    ];
    expect(ids(order(found, NOW, 30))).toEqual(['complete-old', 'partial-new']);
  });

  it('prefers the newer of two equal matches, and lets a much better older match stay ahead', () => {
    const found = [
      { id: 'equal-old', rank: -2, at: ago(20), complete: true },
      { id: 'equal-new', rank: -2, at: ago(1), complete: true },
      { id: 'strong-older', rank: -9, at: ago(30), complete: true },
    ];
    expect(ids(order(found, NOW, 30))).toEqual(['strong-older', 'equal-new', 'equal-old']);
  });

  it('halves a match per half-life: twice as good but one half-life older ties, and the newer wins the tie', () => {
    const found = [
      { id: 'better-older', rank: -3, at: ago(30), complete: true },
      { id: 'newer', rank: -1, at: ago(0), complete: true },
    ];
    expect(ids(order(found, NOW, 30))).toEqual(['newer', 'better-older']);
    expect(ids(order(found, NOW, 0))).toEqual(['better-older', 'newer']);
  });
});
