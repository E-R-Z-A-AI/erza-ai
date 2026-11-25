import type { ConformanceSample } from '../../module.ts';
import { around, cel, edge, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around(
    [{ id: 'again', type: 'flow.loop', config: { max: 2 } }, { id: 'tick', type: 'data.set', config: { key: 'log', value: cel('"x"') } }],
    [edge('start', 'again'), edge('again', 'tick', 'body'), edge('tick', 'again', 'next', 'again'), edge('again', 'end', 'done')],
    { log: text('append') },
  ),
  input: {}, expect: { status: 'finished', state: { log: ['x', 'x'] } }
};
