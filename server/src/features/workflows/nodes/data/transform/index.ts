import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: [], exportable: false, reason: 'its JSONata engine runs in a separate process the runner does not ship' } };
