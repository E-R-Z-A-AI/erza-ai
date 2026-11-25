import { describe, expect, it } from 'vitest';
import type { MemoryEntry } from '../../contracts/api.ts';
import { relevance } from '../../server/src/features/memory/relevance.ts';

const entry = (id: string, text: string, why?: string) => ({ id, kind: 'decision', text, ...(why ? { why } : {}), projectId: null, createdAt: '2026-01-01T00:00:00.000Z' }) as MemoryEntry;
const tuning = { minChars: 3, prefixChars: 4 };

describe('memory relevance', () => {
  it('counts the request words an entry shares, its reason included, forms of one word matching', () => {
    const score = relevance('Run database migrations before testing', [
      entry('a', 'Migrate the database first', 'tests need the new tables'),
      entry('b', 'Prefer tabs over spaces'),
      entry('c', 'Testing uses vitest'),
      entry('d', 'Invoices go out monthly'),
    ], tuning);
    expect([...score]).toEqual([['a', 3], ['b', 0], ['c', 1], ['d', 0]]);
  });

  it('ignores a word most entries share, and words shorter than the minimum', () => {
    const score = relevance('fix the build', [entry('a', 'the build uses vite'), entry('b', 'the logo is blue'), entry('c', 'the office is in Amman'), entry('d', 'invoices go out monthly')], tuning);
    expect([...score]).toEqual([['a', 1], ['b', 0], ['c', 0], ['d', 0]]);
    expect(relevance('a an of', [entry('a', 'a an of')], tuning).get('a')).toBe(0);
    expect(relevance('', [entry('a', 'anything')], tuning).get('a')).toBe(0);
  });

  it('folds case and Arabic spelling', () => {
    expect(relevance('أسعار الخبز', [entry('a', 'اسعار الخبز ترتفع في الشتاء')], tuning).get('a')).toBe(2);
  });
});
