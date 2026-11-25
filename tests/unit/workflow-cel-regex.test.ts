import { describe, expect, it } from 'vitest';
import { compileSafeRegex } from '../../server/src/features/workflows/expression/safe-regex/index.ts';
import { LIMITS, run } from '../support/cel-world.ts';

const budget = (left = 1e9) => ({ take: (n: number) => { if ((left -= n) < 0) throw new Error('The condition took too many steps.'); }, now: () => 0 });
const LIM = { chars: 200, states: 500 };
const test = (pattern: string, text: string) => {
  const r = compileSafeRegex(pattern, LIM);
  if (!r.ok) throw new Error(r.error);
  return r.test(text, budget());
};

const PAIRS: [string, string][] = [
  ['abc', 'xabcx'], ['abc', 'abd'], ['^abc', 'abcd'], ['^abc', 'xabc'], ['abc$', 'xabc'], ['abc$', 'abcx'],
  ['a.c', 'abc'], ['a.c', 'a\nc'], ['a*', ''], ['^a+$', 'aaa'], ['^a+$', 'aab'], ['^colou?r$', 'color'],
  ['^colou?r$', 'colour'], ['^a{3}$', 'aaa'], ['^a{3}$', 'aa'], ['^a{2,}$', 'aaaaa'], ['^a{2,3}$', 'aaaa'], ['^a{0,1}b', 'b'],
  ['[a-z]+', '123abc'], ['^[a-z]+$', 'abC'], ['^[^0-9]+$', 'abc'], ['^[^0-9]+$', 'ab1'], ['\\d{3}-\\d{4}', 'call 555-1234'],
  ['^\\w+$', 'hello_1'], ['^\\w+$', 'hi there'], ['\\s', 'a b'], ['^\\S+$', 'a\tb'], ['^\\D+$', 'abc'], ['\\W', 'abc'],
  ['^(ab)+$', 'ababab'], ['^(ab)+$', 'ababa'], ['^(?:cat|dog)s?$', 'dogs'], ['^(?:cat|dog)s?$', 'cow'], ['a|b|c', 'xxc'],
  ['^\\.\\\\$', '.\\'], ['^[.]+$', '...'], ['^[a\\-z]+$', 'a-z'], ['^[-a]+$', '-a-'], ['^a+?b$', 'aaab'], ['^a{1,3}?$', 'aa'],
  ['^\\x41\\u0042$', 'AB'], ['^\\t\\n$', '\t\n'], ['^(a|ab)(c|bcd)$', 'abcd'], ['(a*)*b', 'aaab'], ['^(a*)*$', 'aaaa'],
  ['^[\\d.]+$', '3.14'], ['^\\$\\d+$', '$40'], ['^[]$', ''], ['x{', 'x{'], ['^$', ''], ['ب+', 'كتب'],
];

describe('safe matches(): a linear-time matcher', () => {
  it('agrees with RegExp on the supported subset', () => {
    expect(PAIRS.length).toBeGreaterThanOrEqual(50);
    for (const [p, t] of PAIRS) expect(test(p, t), `${p} on ${JSON.stringify(t)}`).toBe(new RegExp(p).test(t));
  });

  it('refuses features it cannot run in linear time with a plain reason', () => {
    const refused: [string, string][] = [
      ['(a)\\1', 'Back-references'], ['a(?=b)', 'Look-ahead'], ['a(?!b)', 'Look-ahead'], ['(?<=a)b', 'Look-behind'], ['(?<!a)b', 'Look-behind'],
      ['(?<n>a)', 'Named groups'], ['(?i)a', 'Flags'], ['a*+', 'Possessive'], ['\\p{L}', 'property'], ['\\k<n>', 'Named back-references'],
      ['\\bword', 'Word boundaries'], ['*a', 'Nothing to repeat'], ['(a', 'not closed'], ['a)', 'no "("'], ['[a', 'not closed'], ['[z-a]', 'out of order'], ['a{3,1}', 'out of order'],
    ];
    for (const [p, why] of refused) {
      const r = compileSafeRegex(p, LIM);
      expect(r.ok, p).toBe(false);
      expect(!r.ok && r.error, p).toContain(why);
    }
  });

  it('a catastrophic pattern answers at once and correctly', () => {
    const t0 = performance.now();
    expect(run('matches("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!", "^(a+)+$")')).toBe(false);
    expect(run('matches("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "^(a+)+$")')).toBe(true);
    expect(performance.now() - t0).toBeLessThan(50);
  });

  it('refuses an oversize pattern, one over the state cap, and a text over the step budget', () => {
    expect(() => run(`matches("a", "${'a'.repeat(LIMITS.regexChars + 1)}")`)).toThrow(`at most ${LIMITS.regexChars} characters`);
    expect(() => run('matches("a", "(a{10}){10}")')).toThrow('too large');
    expect(() => run('matches(state.t, "^a+$")', { state: { t: 'a'.repeat(2_000) } }, 5_000)).toThrow('took too many steps');
    expect(() => run('matches("a", "(a)\\\\1")')).toThrow('Back-references');
  });
});
