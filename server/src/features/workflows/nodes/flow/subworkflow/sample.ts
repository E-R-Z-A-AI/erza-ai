import type { ConformanceSample } from '../../module.ts';
import { anything, cel, selfCalling } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: selfCalling({ id: 'call', type: 'flow.subworkflow', config: { workflowId: 'sample', inputs: { leaf: cel('true') }, output: 'child' } }, { child: anything }),
  input: { leaf: false }, expect: { status: 'finished' }
};
