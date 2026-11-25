import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'recall', type: 'memory.search', config: { query: 'release', output: 'found' } }, { found: anything }), input: {}, expect: { status: 'finished' }
};
