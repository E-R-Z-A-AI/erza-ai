import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'hold', type: 'flow.wait_event', config: { secret: 'HOOK_SECRET', output: 'event' } }, { event: anything }), input: {}, expect: { status: 'parked' }
};
