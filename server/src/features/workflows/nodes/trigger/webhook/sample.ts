import type { ConformanceSample } from '../../module.ts';
import { triggered } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: triggered({ id: 'start', type: 'trigger.webhook', config: { secret: 'HOOK_SECRET' } }), input: {}, expect: { status: 'finished' }
};
