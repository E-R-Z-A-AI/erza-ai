import type { ConformanceSample } from '../../module.ts';
import { anything, cel, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'order', type: 'data.transform', config: { input: cel('[{"n": 2}, {"n": 1}]'), output: 'sorted', transform: { mode: 'sort', by: [{ field: 'n', order: 'asc' }] } } }, { sorted: anything }),
  input: {}, expect: { status: 'finished', state: { sorted: [{ n: 1 }, { n: 2 }] } },
};
