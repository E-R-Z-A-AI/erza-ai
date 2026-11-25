import type { ConformanceSample } from '../../module.ts';
import { around, cel, edge, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around(
    [{ id: 'each', type: 'flow.foreach', config: { items: cel('inputs.items'), item: 'item' } }, { id: 'keep', type: 'data.set', config: { key: 'last', value: cel('state.item') } }],
    [edge('start', 'each'), edge('each', 'keep', 'body'), edge('keep', 'each', 'next', 'again'), edge('each', 'end', 'done')],
    { item: text(), last: text() },
  ),
  input: { items: ['a', 'b'] }, expect: { status: 'finished', state: { last: 'b' } }
};
