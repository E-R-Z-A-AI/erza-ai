import type { ConformanceSample } from '../../module.ts';
import { anything } from '../../sample.ts';
import { inProject } from '../shared.ts';

export const sample: ConformanceSample = {
  definition: inProject({ id: 'merge', type: 'git.integrate', config: { branch: 'card/run-1-item', output: 'merged' } }, { merged: anything }),
  input: {}, expect: { status: 'finished', state: { merged: { outcome: 'clean', files: [] } } },
};
