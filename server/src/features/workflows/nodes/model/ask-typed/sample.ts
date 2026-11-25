import type { ConformanceSample } from '../../module.ts';
import { around, edge, anything } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around(
    [{ id: 'judge', type: 'model.ask_typed', config: { state: 'a message', question: 'Is it polite?', kind: 'yes_no', output: 'verdict' } }],
    [edge('start', 'judge'), edge('judge', 'end', 'yes'), edge('judge', 'end', 'no'), edge('judge', 'end', 'unsure')],
    { verdict: anything },
  ),
  input: {}, expect: { status: 'finished', state: { verdict: { answer: 'yes', probability: 0.95 } } },
};
