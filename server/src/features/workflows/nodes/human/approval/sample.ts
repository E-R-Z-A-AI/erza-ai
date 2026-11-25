import type { ConformanceSample } from '../../module.ts';
import { around, edge } from '../../sample.ts';

export const sample: ConformanceSample = {
  definition: around([{ id: 'ask', type: 'human.approval', config: { message: 'Approve?' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]),
  input: {}, expect: { status: 'parked' }
};
