import { expect, it } from 'vitest';
import { wordsFor } from '../../web/src/features/setup/words.ts';

it('Arabic setup says the known detail lines in Arabic and keeps the value left to right', () => {
  const ar = wordsFor('ar');
  expect(ar.detail('62.3 GB free')).toEqual({ say: 'مساحة فارغة', value: '62.3 GB' });
  expect(ar.detail('build 26300')).toEqual({ say: 'الإصدار', value: '26300' });
  expect(ar.detail('not installed (looked at C:/x/claude.exe)')).toEqual({ say: 'غير مثبّت، بحثتُ في', value: 'C:/x/claude.exe' });
  expect(ar.detail('2.1.0, not signed in').say).toBe('غير مسجَّل الدخول');
  expect(ar.detail('something new')).toEqual({ say: '', value: 'something new' });
  expect(wordsFor('en').detail('62.3 GB free')).toEqual({ say: '', value: '62.3 GB free' });
});
