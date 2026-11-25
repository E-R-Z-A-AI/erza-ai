import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { browser: true, needs: ['network'], untrusted: true, exportable: false, reason: 'the exported runner carries no browser' } };
