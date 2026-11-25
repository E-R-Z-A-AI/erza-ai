import type { ConformanceSample } from '../../module.ts';
import { inProject } from '../../project/shared.ts';

export const sample: ConformanceSample = {
  definition: inProject({ id: 'card', type: 'board.card', config: { card: 'card-1', status: 'in_review', comment: 'Reviewed.' } }), input: {}, expect: { status: 'finished' },
};
