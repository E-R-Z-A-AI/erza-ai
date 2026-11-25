import type { ConformanceSample } from '../../module.ts';
import { triggered } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: { ...triggered({ id: 'start', type: 'trigger.file', config: { projectId: 'proj' } }), settings: { singleRun: true } }, input: {}, expect: { status: 'finished' }
};
