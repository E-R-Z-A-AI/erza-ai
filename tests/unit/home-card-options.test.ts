import { describe, expect, it } from 'vitest';
import { capped } from '../../web/src/features/home/cardCap.ts';

type CardOption = { label: string; note: string; settles: boolean; run: () => void };

const opt = (label: string): CardOption => ({ label, note: label, settles: true, run: () => {} });
const opening: CardOption = { label: 'Open session', note: 'Opens it.', settles: false, run: () => {} };

describe('a decision card never drops a choice silently', () => {
  it('keeps every choice when they fit', () => {
    expect(capped([opt('Approve'), opt('Deny')], [opt('Dismiss')], opening).map((o) => o.label)).toEqual(['Approve', 'Deny', 'Dismiss']);
  });

  it('past the cap, keeps the first choices and the dismiss, and Open shows the rest', () => {
    const many = ['A1', 'A2', 'A3', 'A4', 'A5'].map(opt);
    const out = capped(many, [opt('Skip')], opening);
    expect(out.map((o) => o.label)).toEqual(['A1', 'A2', 'A3', 'Open session', 'Skip']);
    expect(out[3].note).toContain('2 more');
    expect(out).toHaveLength(5);
  });
});
