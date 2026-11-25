import type { ConformanceSample } from '../../module.ts';
import { anything } from '../../sample.ts';
import { inProject } from '../shared.ts';

export const sample: ConformanceSample = {
  definition: inProject({ id: 'list', type: 'project.files', config: { folder: '.agents/specs', pattern: '*.md', output: 'files' } }, { files: anything }),
  input: {}, expect: { status: 'finished', state: { files: [{ path: '.agents/specs/01-sample.md' }] } },
};
