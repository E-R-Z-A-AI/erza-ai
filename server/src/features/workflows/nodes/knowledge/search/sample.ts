import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'find', type: 'knowledge.search', config: { query: 'release', output: 'hits', limit: 2 } }, { hits: anything }), input: {}, expect: { status: 'finished' }
};
