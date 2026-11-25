import type { ConformanceSample } from '../../module.ts';
import { triggered } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: triggered({ id: 'start', type: 'trigger.service', config: { connection: 'c1', service: 'gmail', trigger: 'new-email' } }), input: {}, expect: { status: 'finished' }
};
