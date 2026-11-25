import type { ConformanceSample } from '../../module.ts';
import { anything, cel, straight } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: straight({ id: 'add', type: 'knowledge.ingest', config: { source: cel('inputs.file'), projectId: 'research', output: 'added' } }, { added: anything }),
  input: {}, expect: { status: 'failed' },
};
