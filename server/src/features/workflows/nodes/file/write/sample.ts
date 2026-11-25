import type { ConformanceSample } from '../../module.ts';
import { anything, cel, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'save', type: 'file.write', config: { folder: 'erza-output', name: 'report.md', file: cel('inputs.file'), output: 'saved' } }, { saved: anything }),
  input: {}, expect: { status: 'failed' },
};
