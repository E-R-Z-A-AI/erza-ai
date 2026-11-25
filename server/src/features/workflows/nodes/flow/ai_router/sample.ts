import type { ConformanceSample } from '../../module.ts';
import { around, cel, edge, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around(
    [{ id: 'gate', type: 'flow.ai_router', config: { profileId: 'p', cases: [{ name: 'case', description: 'when this applies' }] } }, { id: 'pick', type: 'data.set', config: { key: 'label', value: cel('"picked"') } }],
    [edge('start', 'gate'), edge('gate', 'pick', 'case'), edge('gate', 'end', 'default'), edge('pick', 'end')],
    { label: text() },
  ),
  input: {}, expect: { status: 'finished' }
};
