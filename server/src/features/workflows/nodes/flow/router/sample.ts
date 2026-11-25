import type { ConformanceSample } from '../../module.ts';
import { around, cel, edge, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around(
    [{ id: 'gate', type: 'flow.router', config: { cases: ['case'] } }, { id: 'pick', type: 'data.set', config: { key: 'label', value: cel('"picked"') } }],
    [edge('start', 'gate'), { ...edge('gate', 'pick', 'case'), when: cel('inputs.n > 5') }, edge('gate', 'end', 'default'), edge('pick', 'end')],
    { label: text() },
  ),
  input: { n: 9 }, expect: { status: 'finished', state: { label: 'picked' } }
};
