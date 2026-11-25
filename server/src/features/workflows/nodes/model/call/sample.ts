import type { ConformanceSample } from '../../module.ts';
import { straight, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'ask', type: 'model.call', config: { profileId: 'p', prompt: 'go', output: 'out' } }, { out: text() }), input: {}, expect: { status: 'finished', state: { out: 'model-says' } }
};
