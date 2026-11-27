import type { NodeModule } from '../../module.ts';
import { PROJECT_TRAITS } from '../shared.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

// It runs the project's own commands on this computer, so publish asks for it as a widening.
export const node: NodeModule = { spec, step, sample, traits: { ...PROJECT_TRAITS, reach: () => ({ paths: ['host:run-project-checks'] }) } };
