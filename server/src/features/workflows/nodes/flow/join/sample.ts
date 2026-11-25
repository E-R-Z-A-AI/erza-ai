import type { ConformanceSample } from '../../module.ts';
import { around, cel, edge, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around(
    [{ id: 'a', type: 'data.set', config: { key: 'a', value: cel('"x"') } }, { id: 'b', type: 'data.set', config: { key: 'b', value: cel('"y"') } }, { id: 'both', type: 'flow.join', config: { wait: 'all' } }],
    [edge('start', 'a'), edge('start', 'b'), edge('a', 'both'), edge('b', 'both'), edge('both', 'end')],
    { a: text(), b: text() },
  ),
  input: {}, expect: { status: 'finished', state: { a: 'x', b: 'y' } }
};
