import type { ConformanceSample } from '../../module.ts';
import { straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'tell', type: 'notify', config: { message: 'Done' } }), input: {}, expect: { status: 'finished' }
};
