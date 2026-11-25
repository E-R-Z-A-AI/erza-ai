import type { ConformanceSample } from '../../module.ts';
import { straight, text } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'lead', type: 'agent.dispatch', config: { personaId: 'planner', prompt: 'split it', output: 'report', members: [{ personaId: 'builder', writes: ['src/**'] }] } }, { report: text() }), input: {}, expect: { status: 'finished', state: { report: 'planner-says-1' } }
};
