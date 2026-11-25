import { describe, expect, it } from 'vitest';
import { foldedTerms, foldText, plural } from '../../server/src/shared/text.ts';

describe('foldText', () => {
  it('makes Arabic spelling variants and tashkeel compare equal', () => {
    expect(foldText('أبحاث')).toBe(foldText('ابحاث'));
    expect(foldText('إدارة')).toBe(foldText('اداره'));
    expect(foldText('مُستَشفى')).toBe(foldText('مستشفي'));
    expect(foldText('آخر')).toBe(foldText('اخر'));
    expect(foldText('مسؤول')).toBe(foldText('مسوول'));
    expect(foldText('ـــتقرير')).toBe(foldText('تقرير'));
  });

  it('folds presentation forms, eastern digits, case and Latin accents', () => {
    expect(foldText('ﻷ')).toBe(foldText('لأ'));
    expect(foldText('٢٠٢٦ ۴')).toBe('2026 4');
    expect(foldText('Café RÉSUMÉ')).toBe('cafe resume');
  });

  it('splits mixed Arabic and English text into folded terms', () => {
    expect(foldedTerms('خطة التسويق Q3: Budget-2026، المُراجعة')).toEqual(['خطه', 'التسويق', 'q3', 'budget', '2026', 'المراجعه']);
  });
});

describe('plural', () => {
  it('counts in English, entries and addresses included', () => {
    expect(plural(1, 'entry')).toBe('1 entry');
    expect(plural(5, 'entry')).toBe('5 entries');
    expect(plural(0, 'day')).toBe('0 days');
    expect(plural(2, 'address')).toBe('2 addresses');
    expect(plural(3, 'project')).toBe('3 projects');
  });
});
