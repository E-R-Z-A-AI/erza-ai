import type { ConformanceSample } from '../../module.ts';
import { straight, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'work', type: 'agent.loop', config: { profileId: 'p', prompt: 'go', tools: [{ connectionId: 'c1', tool: 'refund' }], output: 'out' } }, { out: text() }), input: {}, expect: { status: 'parked' }
};
