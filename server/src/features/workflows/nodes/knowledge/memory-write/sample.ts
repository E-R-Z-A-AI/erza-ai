import type { ConformanceSample } from '../../module.ts';
import { straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'offer', type: 'memory.write', config: { text: 'Releases go out on Friday', kind: 'fact' } }), input: {}, expect: { status: 'finished' }
};
