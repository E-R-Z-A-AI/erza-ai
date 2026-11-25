import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['network', 'secrets'], untrusted: true, exportable: false, reason: 'its deliveries and checks belong to the service connections of ERZA' } };
