import type { NodeModule } from '../../module.ts';
import { PROJECT_TRAITS } from '../shared.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

// Merging or undoing writes to the run's branch, so publish asks for it as a widening.
const reach = (config: unknown) => ({ paths: ['check', undefined].includes((config as { mode?: string }).mode) ? [] : ['git:merge-run-branch'] });

export const node: NodeModule = { spec, step, sample, traits: { ...PROJECT_TRAITS, reach } };
