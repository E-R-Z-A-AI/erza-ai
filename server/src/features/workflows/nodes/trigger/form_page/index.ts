import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['person'], untrusted: true, exportable: false, reason: 'its page is served by ERZA to the person who sent the form' } };
