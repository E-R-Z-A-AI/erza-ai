import { describe, expect, it } from 'vitest';
import { titleFromPrompt } from '../../server/src/features/sessions/manager.ts';

describe('a session named from its prompt', () => {
  it('takes the first sentence, keeping a closing quote, and skips blank first lines', () => {
    expect(titleFromPrompt('\n  Fix the login bug. Then run the tests and report.')).toBe('Fix the login bug.');
    expect(titleFromPrompt('Dnaara MVP feedback, 14 Nov: "Invites are not working." A check found three causes.')).toBe('Dnaara MVP feedback, 14 Nov: "Invites are not working."');
    expect(titleFromPrompt('لماذا يفشل الاختبار؟ راجع السجل')).toBe('لماذا يفشل الاختبار؟');
  });

  it('keeps a short line whole, does not cut at a too-early stop, and cuts a long one at a word', () => {
    expect(titleFromPrompt('Hi. please refactor the parser')).toBe('Hi. please refactor the parser');
    expect(titleFromPrompt('word '.repeat(40), 40)).toBe(`${'word '.repeat(7).trimEnd()}…`);
  });
});
