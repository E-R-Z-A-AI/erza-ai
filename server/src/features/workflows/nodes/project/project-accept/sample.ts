import type { ConformanceSample } from '../../module.ts';
import { anything } from '../../sample.ts';
import { inProject } from '../shared.ts';

export const sample: ConformanceSample = {
  definition: inProject({ id: 'accept', type: 'project.accept', config: { card: 'card-1', output: 'checked' } }, { checked: anything }),
  input: {}, expect: { status: 'finished', state: { checked: { outcome: 'none' } } },
};
