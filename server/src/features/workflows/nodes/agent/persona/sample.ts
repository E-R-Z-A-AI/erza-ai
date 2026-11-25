import type { ConformanceSample } from '../../module.ts';
import { straight, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'write', type: 'agent.persona', config: { personaId: 'writer', prompt: 'go', output: 'draft' } }, { draft: text() }), input: {}, expect: { status: 'finished', state: { draft: 'writer-says-1' } }
};
