import type { ConformanceSample } from '../../module.ts';
import { triggered } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: triggered({ id: 'start', type: 'trigger.workflow_finished', config: { workflowId: 'other' } }), input: {}, expect: { status: 'finished' }
};
