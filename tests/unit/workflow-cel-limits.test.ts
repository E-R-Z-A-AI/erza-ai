import { describe, expect, it } from 'vitest';
import { LIMITS, run } from '../support/cel-world.ts';

describe('CEL output caps', () => {
  it('padStart, replace, json.parse depth, sort length and produced text and lists are capped', () => {
    expect(() => run(`padStart("x", ${LIMITS.valueChars + 1})`)).toThrow(`at most ${LIMITS.valueChars}`);
    expect(() => run(`replace(state.t, "a", "aaaa")`, { state: { t: 'a'.repeat(300) } })).toThrow('longer than');
    const nested = (n: number) => '['.repeat(n) + ']'.repeat(n);
    expect(run(`json.parse("${nested(LIMITS.jsonDepth)}")`)).toBeTruthy();
    expect(() => run(`json.parse("${nested(LIMITS.jsonDepth + 1)}")`)).toThrow('levels of nesting');
    expect(run('json.parse("[\\"[[[[[[\\"]")')).toEqual(['[[[[[[']);
    expect(() => run('sort(state.l)', { state: { l: Array.from({ length: LIMITS.listItems + 1 }, (_, i) => i) } })).toThrow(`at most ${LIMITS.listItems} items`);
    expect(() => run('split(state.t, "")', { state: { t: 'x'.repeat(LIMITS.listItems + 1) } })).toThrow(`more than ${LIMITS.listItems} items`);
    expect(() => run('json.stringify(state.t)', { state: { t: 'x'.repeat(LIMITS.valueChars) } })).toThrow('longer than');
    expect(() => run('format("2026-01-01", state.p)', { state: { p: 'YYYY'.repeat(300) } })).toThrow('longer than');
  });

  it('a text over the read cap is refused by json.parse before parsing', () => {
    expect(() => run('json.parse(state.t)', { state: { t: ' '.repeat(LIMITS.valueChars + 1) } }, 1e9)).toThrow(`at most ${LIMITS.valueChars} characters`);
  });

  it('expensive calls draw on the step budget', () => {
    expect(() => run('replace(state.t, "a", "b")', { state: { t: 'a'.repeat(900) } }, 100)).toThrow('took too many steps');
  });
});
