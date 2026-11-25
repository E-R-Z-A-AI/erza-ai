import type { ConformanceSample } from '../../module.ts';
import { around, cel, edge, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around(
    [{ id: 'check', type: 'flow.guard', config: { value: cel('inputs.text'), mode: 'rules', rules: [{ kind: 'pii' }], action: 'check', reason: 'why' } }],
    [edge('start', 'check'), edge('check', 'end', 'pass'), edge('check', 'end', 'fail')],
    { why: text() },
  ),
  input: { text: 'a plain sentence' }, expect: { status: 'finished' }
};
