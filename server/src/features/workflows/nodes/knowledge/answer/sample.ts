import type { ConformanceSample } from '../../module.ts';
import { anything, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'answer', type: 'knowledge.answer', config: { question: 'When is the release?', profileId: 'p', output: 'answer' } }, { answer: anything }), input: {}, expect: { status: 'finished' }
};
