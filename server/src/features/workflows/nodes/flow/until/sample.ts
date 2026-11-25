import type { ConformanceSample } from '../../module.ts';
import { around, cel, edge, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around(
    [{ id: 'repeat', type: 'flow.until', config: { condition: cel('state.i >= 0'), max: 3, index: 'i' } }, { id: 'tick', type: 'data.set', config: { key: 'log', value: cel('"x"') } }],
    [edge('start', 'repeat'), edge('repeat', 'tick', 'body'), edge('tick', 'repeat', 'next', 'again'), edge('repeat', 'end', 'done')],
    { i: { schema: { type: 'number' }, reducer: 'last' }, log: text('append') },
  ),
  input: {}, expect: { status: 'finished', state: { i: 0, log: ['x'] } }
};
