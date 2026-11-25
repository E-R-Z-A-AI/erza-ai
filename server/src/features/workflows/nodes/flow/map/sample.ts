import type { ConformanceSample } from '../../module.ts';
import { anything, cel, selfCalling } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: selfCalling({ id: 'fan', type: 'flow.map', config: { items: cel('inputs.items'), workflowId: 'sample', input: { leaf: cel('true') }, output: 'results' } }, { results: anything }),
  input: { leaf: false, items: ['a', 'b'] }, expect: { status: 'finished' }
};
