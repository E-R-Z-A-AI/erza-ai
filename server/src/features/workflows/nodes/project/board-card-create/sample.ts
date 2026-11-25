import type { ConformanceSample } from '../../module.ts';
import { anything, cel } from '../../sample.ts';
import { inProject } from '../shared.ts';

export const sample: ConformanceSample = {
  definition: inProject({ id: 'make', type: 'board.card.create', config: { cards: cel('[{"title": "Write the parser", "key": "T-001"}]'), output: 'made' } }, { made: anything }),
  input: {}, expect: { status: 'finished', state: { made: [{ key: 'T-001', created: true }] } },
};
