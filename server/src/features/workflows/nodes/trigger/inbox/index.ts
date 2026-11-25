import type { NodeModule } from '../../module.ts';
import { sample } from './sample.ts';
import { spec } from './spec.ts';
import { step } from './step.ts';

export const node: NodeModule = { spec, step, sample, traits: { needs: ['erza-store'], untrusted: true, exportable: false, reason: 'it is started by the ERZA Inbox' } };
