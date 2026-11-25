import type { ConformanceSample } from '../../module.ts';
import { anything, cel, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'table', type: 'file.convert', config: { pair: 'json>md', source: cel('[{"a": 1}]'), output: 'table' } }, { table: anything }),
  input: {}, expect: { status: 'failed' },
};
