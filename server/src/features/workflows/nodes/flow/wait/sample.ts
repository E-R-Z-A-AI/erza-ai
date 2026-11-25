import type { ConformanceSample } from '../../module.ts';
import { straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'nap', type: 'flow.wait', config: { duration: { amount: 1, unit: 'hours' } } }), input: {}, expect: { status: 'parked' }
};
