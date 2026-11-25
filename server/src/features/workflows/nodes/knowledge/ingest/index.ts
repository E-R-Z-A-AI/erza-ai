import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['files', 'erza-store', 'network'], untrusted: true, fileStore: true, exportable: false, reason: 'it writes into a project\'s documents in ERZA, which an exported runner does not have' } };
