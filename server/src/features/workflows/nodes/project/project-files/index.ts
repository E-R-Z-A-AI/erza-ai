import type { NodeModule } from '../../module.ts';
import { PROJECT_TRAITS } from '../shared.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { ...PROJECT_TRAITS, reach: (c) => ({ paths: [(c as { folder: string }).folder] }) } };
