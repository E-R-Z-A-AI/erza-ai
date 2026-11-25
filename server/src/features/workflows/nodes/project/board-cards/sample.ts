import type { ConformanceSample } from '../../module.ts';
import { anything } from '../../sample.ts';
import { inProject } from '../shared.ts';

export const sample: ConformanceSample = {
  definition: inProject({ id: 'cards', type: 'board.cards', config: { status: ['todo'], output: 'cards' } }, { cards: anything }),
  input: {}, expect: { status: 'finished', state: { cards: [{ id: 'card-1', status: 'todo' }] } },
};
