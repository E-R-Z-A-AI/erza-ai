import type { ConformanceSample } from '../../module.ts';
import { around, edge } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around([], [edge('start', 'end')]), input: {}, expect: { status: 'finished' }
};
