import { describe, expect, it } from 'vitest';
import { clip, slug } from '../../server/src/shared/text.ts';
import { DAY_MS, isoDay } from '../../server/src/shared/time.ts';

describe('shared text and time helpers', () => {
  it('clip keeps short text and ends cut text with an ellipsis within the limit', () => {
    expect(clip('short', 10)).toBe('short');
    expect(clip('abcdefghij', 5)).toBe('abcd…');
    expect(clip('abc', 0)).toBe('…');
  });

  it('slug makes an ASCII name with no dash at either end, even after the cut', () => {
    expect(slug('  Fix the Login!! timeout ', 40)).toBe('fix-the-login-timeout');
    expect(slug('ab cd', 3)).toBe('ab');
    expect(slug('مشروع', 20)).toBe('');
  });

  it('isoDay counts whole days back from the given moment in UTC', () => {
    const now = new Date('2026-03-01T05:00:00Z');
    expect(isoDay(0, now)).toBe('2026-03-01');
    expect(isoDay(1, now)).toBe('2026-02-28');
    expect(DAY_MS).toBe(24 * 60 * 60 * 1000);
  });
});
