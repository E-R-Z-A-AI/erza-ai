import type { ConformanceSample } from '../../module.ts';
import { triggered } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: triggered({ id: 'start', type: 'trigger.inbox', config: { kinds: ['health'] } }), input: {}, expect: { status: 'finished' }
};
