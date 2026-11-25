import { describe, expect, it } from 'vitest';
import { runRule } from '../../server/src/features/workflows/agent/guard-rules.ts';

const limits = { regexChars: 200, textChars: 10_000 };

describe('a guard regex rule', () => {
  it.each(['^(a|aa)+$', '^(a|a)*$', '^(\d|\d\d)+$'])('refuses the alternation that backtracks without end: %s', (pattern) => {
    const started = Date.now();
    const out = runRule({ kind: 'regex', value: pattern } as never, `${'a'.repeat(5_000)}!`, limits);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(out.passed).toBe(false);
  }, 20_000);

  it('still runs an ordinary pattern', () => {
    expect(runRule({ kind: 'regex', value: 'secret-[0-9]+' } as never, 'x secret-42', limits).passed).toBe(false);
    expect(runRule({ kind: 'regex', value: '(cat|dog)s?' } as never, 'a bird', limits).passed).toBe(true);
  });
});

describe('a guard link rule', () => {
  it('reads x.com as the host and below, *.x.com as only below, like the agent proxy', () => {
    const urls = (value: object, text: string) => runRule({ kind: 'urls', value } as never, text, limits).passed;
    expect(urls({ deny: ['*.example.com'] }, 'see https://a.example.com/x')).toBe(false);
    expect(urls({ deny: ['*.example.com'] }, 'see https://example.com/x')).toBe(true);
    expect(urls({ deny: ['example.com'] }, 'see https://A.Example.com./x')).toBe(false);
    expect(urls({ allow: ['*.example.com'] }, 'see https://evilexample.com/x')).toBe(false);
  });
});
