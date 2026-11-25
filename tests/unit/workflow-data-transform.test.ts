import { afterAll, describe, expect, it } from 'vitest';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { sourceOf } from '../../server/src/features/workflows/nodes/data/transform/presets.ts';
import { mode, type TransformMode } from '../../server/src/features/workflows/nodes/data/transform/spec.ts';
import { step } from '../../server/src/features/workflows/nodes/data/transform/step.ts';
import type { NodeContext } from '../../server/src/features/workflows/engine/steps.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { anything, cel, straight } from '../../server/src/features/workflows/nodes/sample.ts';
import { transformLang } from '../support/transform-lang.ts';

const lang = transformLang({ inputBytes: 2_000 });
afterAll(() => lang.close());
const ROWS = [{ id: 1, customer: 'a', amount: 5, tags: ['x', 'y'] }, { id: 2, customer: 'b', amount: 7, tags: [] }, { id: 3, customer: 'a', amount: 9, tags: ['z'] }];
const OTHER = [{ customer: 'a', city: 'Amman' }];

async function apply(transform: unknown, rows: unknown = ROWS, bindings: Partial<NodeContext['bindings']> = {}) {
  const parsed = mode.parse(transform);
  const node = { id: 't', type: 'data.transform', config: { input: cel('state.rows'), output: 'out', transform: parsed } };
  const evaluate = (x: { src: string }) => (x.src === 'state.rows' ? rows : OTHER);
  const r = await step.run({ node, evaluate, signal: new AbortController().signal, run: { id: 'run-1' }, bindings: { lang, ...bindings } } as unknown as NodeContext);
  return (r as unknown as { writes: { out: unknown } }).writes.out;
}

describe('data.transform presets (AC-10)', () => {
  it('each mode gives the expected rows on the sample rows', async () => {
    expect(await apply({ mode: 'filter', where: [{ field: 'customer', op: 'eq', value: 'a' }] })).toEqual([ROWS[0], ROWS[2]]);
    expect(await apply({ mode: 'filter', where: [{ field: 'amount', op: 'gt', value: 6 }, { field: 'tags', op: 'exists' }], match: 'all' })).toEqual([ROWS[1], ROWS[2]]);
    expect(await apply({ mode: 'filter', where: [{ field: 'customer', op: 'contains', value: 'b' }, { field: 'id', op: 'eq', value: 3 }], match: 'any' })).toEqual([ROWS[1], ROWS[2]]);
    expect(await apply({ mode: 'sort', by: [{ field: 'customer', order: 'asc' }, { field: 'amount', order: 'desc' }] })).toEqual([ROWS[2], ROWS[0], ROWS[1]]);
    expect(await apply({ mode: 'limit', count: 2 })).toEqual([ROWS[0], ROWS[1]]);
    expect(await apply({ mode: 'limit', count: 2, from: 'end' })).toEqual([ROWS[1], ROWS[2]]);
    expect(await apply({ mode: 'limit', count: 0 })).toEqual([]);
    expect(await apply({ mode: 'dedupe', by: 'customer' })).toEqual([ROWS[0], ROWS[1]]);
    expect(await apply({ mode: 'dedupe' }, [1, 1, 2])).toEqual([1, 2]);
    expect(await apply({ mode: 'group', by: 'customer', aggregates: [{ fn: 'count', as: 'n' }, { field: 'amount', fn: 'sum', as: 'total' }, { field: 'id', fn: 'last', as: 'lastId' }] }))
      .toEqual([{ customer: 'a', n: 2, total: 14, lastId: 3 }, { customer: 'b', n: 1, total: 7, lastId: 2 }]);
    expect(await apply({ mode: 'split', field: 'tags' })).toEqual([{ id: 1, customer: 'a', amount: 5, tags: 'x' }, { id: 1, customer: 'a', amount: 5, tags: 'y' }, { id: 3, customer: 'a', amount: 9, tags: 'z' }]);
    expect(await apply({ mode: 'merge', other: cel('state.other'), key: 'customer', join: 'inner' })).toEqual([{ ...ROWS[0], city: 'Amman' }, { ...ROWS[2], city: 'Amman' }]);
    expect(await apply({ mode: 'merge', other: cel('state.other'), key: 'customer' })).toEqual([{ ...ROWS[0], city: 'Amman' }, ROWS[1], { ...ROWS[2], city: 'Amman' }]);
    expect(await apply({ mode: 'rename', map: [{ from: 'customer', to: 'who' }] })).toEqual(ROWS.map(({ customer, ...r }) => ({ ...r, who: customer })));
    expect(await apply({ mode: 'pick', fields: ['id', 'amount'] })).toEqual(ROWS.map((r) => ({ id: r.id, amount: r.amount })));
    expect(await apply({ mode: 'jsonata', source: { lang: 'jsonata', src: '$sum(amount)' } })).toBe(21);
    expect(await apply({ mode: 'jsonata', source: { lang: 'jsonata', src: '$[amount > 100]' } })).toBeNull();
  }, 60_000);

  it('a single match and no match still give a list', async () => {
    expect(await apply({ mode: 'filter', where: [{ field: 'id', op: 'eq', value: 2 }] })).toEqual([ROWS[1]]);
    expect(await apply({ mode: 'filter', where: [{ field: 'id', op: 'eq', value: 99 }] })).toEqual([]);
  });

  it('a field with a backtick, a quote or a space fails the schema; a hostile value stays a string literal', async () => {
    for (const field of ['a`b', 'a"b', 'a b', '$eval']) expect(mode.safeParse({ mode: 'sort', by: [{ field }] }).success, field).toBe(false);
    expect(await apply({ mode: 'filter', where: [{ field: 'customer', op: 'eq', value: '" or true or "' }] })).toEqual([]);
    const a = sourceOf(mode.parse({ mode: 'filter', where: [{ field: 'customer', op: 'eq', value: 'plain' }] }) as TransformMode);
    const b = sourceOf(mode.parse({ mode: 'filter', where: [{ field: 'customer', op: 'eq', value: '"} or $eval("1") or {"' }] }) as TransformMode);
    expect(a.replace('"plain"', 'V')).toBe(b.replace(JSON.stringify('"} or $eval("1") or {"'), 'V'));
  });

  it('a refusal by a hard limit writes one audit note with ids and sizes, never source, input or result (AC-16)', async () => {
    const notes: unknown[] = [];
    const MARK = 'MARKER-7f3';
    await expect(apply({ mode: 'jsonata', source: { lang: 'jsonata', src: `"${MARK}" & $string($)` } }, [{ x: MARK.repeat(200) }], { transformRefused: (r: unknown) => notes.push(r) })).rejects.toThrow('larger than');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ runId: 'run-1', nodeId: 't', failure: 'input-size' });
    expect(JSON.stringify(notes)).not.toContain(MARK);
  });

  it('without a JSONata engine the step and the validator refuse, never falling back', async () => {
    await expect(apply({ mode: 'sort', by: [{ field: 'id' }] }, ROWS, { lang: celLanguage(2_000) })).rejects.toThrow('This engine does not run JSONata.');
    const def = straight({ id: 't', type: 'data.transform', config: { input: cel('inputs.rows'), output: 'out', transform: { mode: 'jsonata', source: { lang: 'jsonata', src: '$' } } } }, { out: anything });
    expect(validateWorkflow(def, celLanguage(2_000)).issues).toContainEqual(expect.objectContaining({ message: 'This engine does not run JSONata.' }));
    expect(validateWorkflow(def, lang).issues.filter((i) => i.level === 'error')).toEqual([]);
    const bad = straight({ id: 't', type: 'data.transform', config: { input: cel('inputs.rows'), output: 'out', transform: { mode: 'jsonata', source: { lang: 'jsonata', src: '$eval("x")' } } } }, { out: anything });
    expect(validateWorkflow(bad, lang).issues).toContainEqual(expect.objectContaining({ message: expect.stringContaining('$eval is not available') }));
  });
});
