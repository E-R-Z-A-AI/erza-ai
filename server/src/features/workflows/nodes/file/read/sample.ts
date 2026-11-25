import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'take', type: 'file.read', config: { folder: 'docs', name: 'brief.md', output: 'brief' } }, { brief: anything }),
  input: {}, expect: { status: 'failed' },
};
