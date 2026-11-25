import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'compute', type: 'code.run', config: { language: 'javascript', code: 'return { total: 3 };', minLevel: 1, output: 'out' } }, { out: anything }), input: {}, expect: { status: 'finished', state: { out: { total: 3 } } }
};
