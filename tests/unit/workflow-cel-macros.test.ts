import { describe, expect, it } from 'vitest';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { celLibrary } from '../../server/src/features/workflows/expression/cel-functions.ts';
import { LIMITS, run } from '../support/cel-world.ts';

const cel = celLanguage(2_000, celLibrary(LIMITS));
const state = { orders: [{ total: 5, tags: ['a'] }, { total: 12, tags: [] }, { total: 30, tags: ['b'] }] };

describe('CEL list macros and namespaced calls', () => {
  it('map, filter, exists and all bind a name per item, in both call forms', () => {
    expect(run('map(state.orders, o, o.total * 2)', { state })).toEqual([10, 24, 60]);
    expect(run('filter(state.orders, o, o.total > 10).size()', { state })).toBe(2);
    expect(run('state.orders.filter(o, size(o.tags) > 0).map(o, o.total)', { state })).toEqual([5, 30]);
    expect(run('exists(state.orders, o, o.total == 12) && !all(state.orders, o, o.total > 10)', { state })).toBe(true);
    expect(run('all([], x, false) && !exists([], x, true)')).toBe(true);
    expect(run('map([[1, 2], [3]], xs, sum(map(xs, x, x * x)))')).toEqual([5, 9]);
  });

  it('a body that is not true or false fails filter, exists and all', () => {
    expect(() => run('filter([1], x, x)')).toThrow('filter() needs true or false');
    expect(() => run('all([1], x, "yes")')).toThrow('all() needs true or false');
    expect(() => run('map(5, x, x)')).toThrow('map() needs a list, not number.');
  });

  it('the bound name is not a read, and the item name must be plain', () => {
    const r = cel.compile('filter(state.orders, o, o.total > inputs.min)');
    expect(r.ok && r.compiled.reads).toEqual(['inputs.min', 'state.orders']);
    expect(cel.compile('map(state.orders, 1, 2)')).toMatchObject({ ok: false });
    expect(cel.compile('map(state.orders, state, 2)')).toMatchObject({ ok: false });
  });

  it('macros cost a step per item and refuse a list over the item cap before the loop', () => {
    const big = Array.from({ length: LIMITS.listItems + 1 }, (_, i) => i);
    expect(() => run('map(state.big, x, x)', { state: { big } })).toThrow(`at most ${LIMITS.listItems} items`);
    expect(() => run('map(state.l, x, x)', { state: { l: [1, 2, 3, 4, 5] } }, 8)).toThrow('took too many steps');
  });

  it('json.parse and json.stringify are calls; an unknown name keeps the no-method error', () => {
    expect(run('json.stringify(json.parse("[1]"))')).toBe('[1]');
    const r = cel.compile('json.nope(1)');
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.error).toContain('There is no method "nope"');
    expect(run('state.json.parse', { state: { json: { parse: 7 } } })).toBe(7);
  });
});
