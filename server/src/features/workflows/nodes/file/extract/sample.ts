import type { ConformanceSample } from '../../module.ts';
import { anything, cel, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'read', type: 'file.extract', config: { file: cel('inputs.file'), format: 'text', output: 'text' } }, { text: anything }),
  input: {}, expect: { status: 'failed' },
};
