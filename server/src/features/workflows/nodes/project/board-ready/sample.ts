import type { ConformanceSample } from '../../module.ts';
import { anything } from '../../sample.ts';
import { inProject } from '../shared.ts';

export const sample: ConformanceSample = {
  definition: inProject({ id: 'wave', type: 'board.ready', config: { output: 'wave' } }, { wave: anything }),
  input: {}, expect: { status: 'finished', state: { wave: [{ cardId: 'card-1', writes: ['src/a.ts'] }] } },
};
