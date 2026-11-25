import { describe, expect, it } from 'vitest';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';

const cel = celLanguage(2_000);
const run = (src: string, scope: Record<string, unknown> = {}, steps = 1_000) => {
  const r = cel.compile(src);
  if (!r.ok) throw new Error(r.error);
  return r.compiled.evaluate(scope, steps);
};
const scope = { state: { review: { score: 9, notes: ['ok'] }, title: 'Checkout' }, inputs: { lang: 'ar', tags: ['urgent'] } };

describe('workflow conditions', () => {
  it('compare fields, combine with and, or, not, and read missing fields as null', () => {
    expect(run('state.review.score >= 8 && inputs.lang == "ar"', scope)).toBe(true);
    expect(run("!(inputs.lang == 'en') || false", scope)).toBe(true);
    expect(run('state.missing.deep == null', scope)).toBe(true);
    expect(run('"urgent" in inputs.tags && size(state.review.notes) == 1', scope)).toBe(true);
    expect(run('state["title"] + " flow"', scope)).toBe('Checkout flow');
    expect(run('startsWith(lower(state.title), "check") && contains([1, 2], 2)', scope)).toBe(true);
    expect(run('(1 + 2) * 3 - 4 / 2 % 3', scope)).toBe(7);
    expect(run('inputs.tags[0] == "urgent"', scope)).toBe(true);
  });

  it('choose with ?:, and turn values to text, split and join them', () => {
    expect(run('inputs.lang == "ar" ? "rtl" : "ltr"', scope)).toBe('rtl');
    expect(run('state.review.score > 100 ? 1 : state.review.score > 5 ? 2 : 3', scope)).toBe(2);
    expect(run('[true ? 1 : 2, false ? 1 : 2]')).toEqual([1, 2]);
    expect(run('"n=" + string(state.review.score) + string(null) + string([1, "a"])', scope)).toBe('n=9null[1,"a"]');
    expect(run('int("42") + int(3.9) + int(" -2 ")')).toBe(43);
    expect(run('join(split("a,b,c", ","), "-") + join([1, 2])')).toBe('a-b-c12');
    expect(run('trim("  x ")')).toBe('x');
    expect(run('{"a": 1, b: state.title, "__proto__": 2}', scope)).toEqual(Object.fromEntries([['a', 1], ['b', 'Checkout'], ['__proto__', 2]]));
    expect(run('{}')).toEqual({});
    expect(cel.compile('{"a" 1}')).toMatchObject({ ok: false });
    expect(() => run('1 ? 2 : 3')).toThrow(/needs true or false/);
    expect(() => run('int("x")')).toThrow(/int\(\) needs a number/);
    expect(() => run('join("a")')).toThrow(/join\(\) needs a list/);
    expect(cel.compile('a ? b')).toMatchObject({ ok: false });
    const r = cel.compile('state.a ? inputs.b : state.c');
    expect(r.ok && r.compiled.reads).toEqual(['inputs.b', 'state.a', 'state.c']);
    expect(() => run('true ? 1 + 1 + 1 + 1 : 0', {}, 4)).toThrow(/too many steps/);
  });

  it('list the state and inputs fields a condition reads', () => {
    const r = cel.compile('state.review.score >= 8 && inputs.lang == "ar" || size(state.drafts) > 0 && state["x"] == 1');
    expect(r.ok && r.compiled.reads).toEqual(['inputs.lang', 'state.drafts', 'state.review', 'state.x']);
  });

  it('refuse bad text with where it went wrong, and wrong types and runaway work at run time', () => {
    expect(cel.compile('state.a >= ')).toMatchObject({ ok: false, error: 'The condition ends too early.' });
    expect(cel.compile('eval("x")')).toMatchObject({ ok: false, error: expect.stringMatching(/no function "eval"/) });
    expect(cel.compile('a = 1')).toMatchObject({ ok: false, at: 2 });
    expect(cel.compile('"open')).toMatchObject({ ok: false, error: 'A text value is not closed.' });
    expect(celLanguage(5).compile('1 + 1 + 1')).toMatchObject({ ok: false });
    expect(() => run('1 && true')).toThrow(/needs true or false/);
    expect(() => run('"a" < 2')).toThrow(/compares two numbers or two texts/);
    expect(() => run('1 / 0')).toThrow(/Division by zero/);
    expect(() => run('1 + 1 + 1 + 1 + 1 + 1', {}, 5)).toThrow(/too many steps/);
  });

  it('cannot reach anything outside the values it is given', () => {
    expect(run('constructor', {})).toBeNull();
    expect(run('state.constructor', { state: {} })).toBeNull();
    expect(run('state["__proto__"]', { state: {} })).toBeNull();
    expect(run('process', {})).toBeNull();
  });
});
