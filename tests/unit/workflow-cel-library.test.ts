import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { cel, run } from '../support/cel-world.ts';

describe('CEL function library', () => {
  it('text: replace, slice, padStart', () => {
    expect(run('replace("a.b.c", ".", "-")')).toBe('a-b-c');
    expect(run('replace("a$&b", "$&", "x")')).toBe('axb');
    expect(run('slice("hello", 1, 3) + slice("hello", -2)')).toBe('ello');
    expect(run('slice([1, 2, 3, 4], 1, -1)')).toEqual([2, 3]);
    expect(run('padStart("7", 3, "0") + padStart("ab", 4)')).toBe('007  ab');
    expect(() => run('replace(1, "a", "b")')).toThrow('replace() needs text, not number.');
    expect(() => run('replace("a", "", "b")')).toThrow('empty');
    expect(() => run('slice(true, 1)')).toThrow('slice() needs text or a list');
  });

  it('lists: sort and unique', () => {
    expect(run('sort([3, 1, 2])')).toEqual([1, 2, 3]);
    expect(run('sort(["b", "a"], null, "desc")')).toEqual(['b', 'a']);
    const rows = [{ n: 'b', v: 2 }, { n: 'a' }, { n: 'c', v: 1 }, { n: 'd', v: 2 }];
    expect(run('sort(state.rows, "v")', { state: { rows } })).toEqual([rows[2], rows[0], rows[3], rows[1]]);
    expect(run('sort(state.rows, "v", "desc")', { state: { rows } })).toEqual([rows[0], rows[3], rows[2], rows[1]]);
    expect(run('unique([1, 2, 1, {"a": 1}, {"a": 1}])')).toEqual([1, 2, { a: 1 }]);
    expect(() => run('sort([1, "a"])')).toThrow('compares numbers with numbers');
    expect(() => run('sort([1], null, "up")')).toThrow('"asc" or "desc"');
    expect(() => run('unique("ab")')).toThrow('unique() needs a list, not string.');
  });

  it('math: round, min, max, sum', () => {
    expect(run('round(2.5) + round(-2.5)')).toBe(0);
    expect(run('round(1.005, 2)')).toBe(1.01);
    expect(run('round(-1.25, 1)')).toBe(-1.3);
    expect(run('min(3, 1) + max([4, 9, 2]) + min([5])')).toBe(15);
    expect(run('sum([1, 2.5]) + sum([])')).toBe(3.5);
    expect(() => run('round(1, 16)')).toThrow('0 to 15');
    expect(() => run('max([])')).toThrow('empty');
    expect(() => run('sum(["1"])')).toThrow('list of numbers');
  });

  it('json: parse and stringify as namespaced calls', () => {
    expect(run('json.parse("{\\"a\\": [1, 2]}").a[1]')).toBe(2);
    expect(run('json.stringify({"a": [1, "x"]})')).toBe('{"a":[1,"x"]}');
    expect(() => run('json.parse("{nope")')).toThrow('not JSON');
    for (const fence of ['```json', '```', '```JSON']) expect(run('json.parse(state.t)', { state: { t: `${fence}\n[{"title": "a"}]\n` + '```\n' } })).toEqual([{ title: 'a' }]);
    expect(() => run('json.parse(state.t)', { state: { t: 'see ```json\n[]\n```' } })).toThrow('not JSON');
    const parsed = run('json.parse("{\\"__proto__\\": {\\"x\\": 1}}")') as Record<string, unknown>;
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('the existing functions keep their results and check arity at compile', () => {
    expect(run('size("abc") + int("2")')).toBe(5);
    expect(cel.compile('size("a", "b")')).toMatchObject({ ok: false, error: 'size() takes 1 arguments, not 2.' });
    expect(cel.compile('round()')).toMatchObject({ ok: false });
  });

  it('the default library stays the core one: new names need configured limits', () => {
    expect(celLanguage(2_000).compile('round(1)')).toMatchObject({ ok: false });
  });

  it('cel-lib and safe-regex read no clock, randomness, process, network or modules (AC-6)', () => {
    const root = path.resolve(import.meta.dirname, '../../server/src/features/workflows/expression');
    const files = ['cel-lib', 'safe-regex'].flatMap((d) => fs.readdirSync(path.join(root, d)).map((f) => path.join(root, d, f)));
    const bad: string[] = [];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      for (const banned of ['Date.now', 'Math.random', 'process.', 'fetch(', 'require(', 'import(']) if (src.includes(banned)) bad.push(`${path.basename(f)}: ${banned}`);
      if (path.basename(f) !== 'date.ts' && src.includes('new Date(')) bad.push(`${path.basename(f)}: new Date(`);
    }
    expect(bad).toEqual([]);
  });
});
