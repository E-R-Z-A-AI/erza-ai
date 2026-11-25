import type { NodeModule } from '../../module.ts';
import { NOT_SHIPPED } from '../shared.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { fileStore: true, needs: ['files', 'person'], riskFor: (c) => ((c as { overwrite?: boolean }).overwrite ? 'delete' : null), exportable: false, reason: NOT_SHIPPED } };
