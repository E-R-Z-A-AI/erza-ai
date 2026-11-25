import type { ConformanceSample } from '../../module.ts';
import { anything } from '../../sample.ts';
import { inProject } from '../shared.ts';

export const sample: ConformanceSample = {
  definition: inProject({ id: 'tasks', type: 'kit.tasks', config: { states: ['ready'], output: 'tasks' } }, { tasks: anything }),
  input: {}, expect: { status: 'finished', state: { tasks: [{ ref: 'S-001/T-001', state: 'ready' }] } },
};
