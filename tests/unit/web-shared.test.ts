import { describe, expect, it } from 'vitest';
import { scriptDir } from '../../web/src/shared/direction.ts';
import { exactly, settingNamesIn, splitPath, when, withoutSettingNames } from '../../web/src/shared/format.ts';
import { flowLines } from '../../web/src/shared/words.ts';

describe('scriptDir', () => {
  it('follows the script most words are written in, not the first letter', () => {
    expect(scriptDir('تلخيص الاجتماعات: turn a transcript into decisions and action items.')).toBe('ltr');
    expect(scriptDir('Note: القرار في الملف ما زال مفتوحاً حتى الآن')).toBe('rtl');
    expect(scriptDir('أفضل الإجابات القصيرة جداً، in short paragraphs')).toBe('rtl');
  });

  it('ignores numerals and punctuation, and leaves ties to the first letter', () => {
    expect(scriptDir('2026-11-09 — 3 مهام')).toBe('rtl');
    expect(scriptDir('S-001/T-003 v2.1')).toBe('ltr');
    expect(scriptDir('Fix rounding — تقريب المبالغ')).toBe('auto');
    expect(scriptDir('… 42 !')).toBe('auto');
    expect(scriptDir('')).toBe('auto');
  });
});

describe('when', () => {
  const now = Date.parse('2026-11-11T12:00:00Z');
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();

  it('reads relative within a week, in both directions', () => {
    expect(when(at(-10), now)).toBe('just now');
    expect(when(at(-5 * 60), now)).toBe('5 min ago');
    expect(when(at(-3 * 3600), now)).toBe('3 h ago');
    expect(when(at(-86_400), now)).toBe('1 day ago');
    expect(when(at(-3 * 86_400), now)).toBe('3 days ago');
    expect(when(at(20), now)).toBe('in under a minute');
    expect(when(at(90 * 60), now)).toBe('in 2 h');
    expect(when(at(2 * 86_400), now)).toBe('in 2 days');
  });

  it('names a bare day by the local calendar, never as a time in the future', () => {
    const local = new Date(2026, 10, 12, 0, 5).getTime();
    expect(when('2026-11-12', local)).toBe('today');
    expect(when('2026-11-11', local)).toBe('yesterday');
    expect(when('2026-11-09', local)).toBe('3 days ago');
    expect(when('2026-10-01', local)).toMatch(/2026/);
  });

  it('falls back to the day after a week, and says never for nothing', () => {
    expect(when(at(-30 * 86_400), now)).toMatch(/2026/);
    expect(when(null)).toBe('never');
    expect(when('not a date')).toBe('not a date');
  });

  it('gives one exact form with the time, for hover', () => {
    expect(exactly('2026-11-10T03:21:44Z')).toMatch(/2026/);
    expect(exactly(null)).toBeUndefined();
  });
});

describe('withoutSettingNames', () => {
  it('drops only the parentheses that name a setting', () => {
    expect(withoutSettingNames('Add at least 10 eval cases; this one has 0 (ACC_DELIVERY_EVAL_MIN_CASES).')).toBe('Add at least 10 eval cases; this one has 0.');
    expect(withoutSettingNames('off (ACC_EXECUTOR_SANDBOX=none); runs are refused (for now)')).toBe('off; runs are refused (for now)');
    expect(settingNamesIn('off (ACC_EXECUTOR_SANDBOX=none); runs are refused (for now)')).toEqual(['ACC_EXECUTOR_SANDBOX=none']);
  });
});

describe('splitPath', () => {
  it('splits name from folder on either separator', () => {
    expect(splitPath('C:\\repos\\app\\README.md', 60)).toEqual({ name: 'README.md', folder: 'C:\\repos\\app' });
    expect(splitPath('src/app/', 60)).toEqual({ name: 'app', folder: 'src' });
    expect(splitPath('notes.md', 60)).toEqual({ name: 'notes.md', folder: '' });
    expect(splitPath('/etc', 60)).toEqual({ name: 'etc', folder: '/' });
  });

  it('cuts a long folder in the middle, keeping its first and last segments', () => {
    const { folder } = splitPath('C:\\Users\\someone\\AppData\\Local\\agent\\projects\\checkout-service\\.agents\\tasks\\T-001.md', 32);
    expect(folder.length).toBeLessThanOrEqual(32);
    expect(folder.startsWith('C:\\')).toBe(true);
    expect(folder.endsWith('.agents\\tasks')).toBe(true);
    expect(folder).toContain('…');
  });

  it('cuts inside a segment when one segment alone is too long', () => {
    const { folder } = splitPath(`/${'a'.repeat(80)}/file.txt`, 21);
    expect(folder).toContain('…');
    expect(folder.length).toBeLessThanOrEqual(21);
  });
});

describe('flowLines', () => {
  it('joins a sentence wrapped by the kit, and keeps paragraphs, lists and code as written', () => {
    const text = ['Run it (Docker', 'required) first.', '', 'Then:', '- one', '- two', '```', 'a', 'b', '```', 'Done.'];
    const nl = String.fromCharCode(10);
    expect(flowLines(text.join(nl))).toBe(['Run it (Docker required) first.', ...text.slice(2)].join(nl));
  });
});
